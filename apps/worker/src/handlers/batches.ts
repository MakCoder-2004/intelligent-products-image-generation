import {
  afterVariantQc,
  composeQcRetryPrompt,
  decide,
  hasQcMismatch,
  providerErrorSchema,
  qcResultSchema,
  variantCostByProvider,
  type ProviderDecision,
  type ProviderId,
  type ProviderState,
} from "@ipig/core";
import { schema, type Database } from "@ipig/db";
import { enqueueBatchJob, type BatchTransaction } from "@ipig/db/batch-queries";
import {
  batchJobPayloadSchema,
  jobRetryLimit,
  type BatchJobPayload,
  type BatchQueue,
  type createBoss,
} from "@ipig/db/jobs";
import {
  fitsBudget,
  getProviderBudget,
  latestQcSpend,
  releaseQcHold,
  usdToMicros,
  type BatchSpendGuard,
} from "@ipig/db/ledger";
import { createStorage, objectKey } from "@ipig/db/storage";
import {
  BatchSpendBlocked,
  BillingError,
  generatedImageSchema,
  getProviderErrorKind,
  InvalidOutput,
  isRetryable,
  loadProviderSettings,
  providerImageSchema,
  spendFailureSchema,
  withSpend,
  type createProviderRegistry,
  type ProviderSettings,
} from "@ipig/providers";
import { and, eq, ne } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";

const { attempts, batches, batchEvents, qcResults, variants } = schema;
type Batch = typeof batches.$inferSelect;
type Attempt = typeof attempts.$inferSelect;
type Variant = typeof variants.$inferSelect;
type Job = { id: string; signal?: AbortSignal };
type Services = {
  db: Database;
  boss: ReturnType<typeof createBoss>;
  registry: ReturnType<typeof createProviderRegistry>;
  environment: NodeJS.ProcessEnv;
  evaluation?: { batchId: string; retry: boolean };
  ownerBatchId?: string;
};
type Queue = BatchQueue;
const maxJobAttempts = jobRetryLimit + 1;

function regenerationJobId(variantId: string) {
  const hash = createHash("sha256").update(`regeneration:${variantId}`).digest("hex");
  // The ledger keys calls by queue job ID and attempt number for reconciliation.
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `8${hash.slice(13, 16)}`,
    `8${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join("-");
}

async function lockBatchVariant(tx: BatchTransaction, payload: BatchJobPayload) {
  // Serialize state transitions for the batch, including finishing its last variant.
  const [batch] = await tx
    .select()
    .from(batches)
    .where(eq(batches.id, payload.batchId))
    .for("update");
  if (!batch) return;
  const variant = await tx.query.variants.findFirst({
    where: (table, { and, eq }) =>
      and(eq(table.id, payload.variantId), eq(table.batchId, batch.id)),
  });
  if (variant?.generationInput && (variant.status === "queued" || variant.status === "running")) {
    return { batch, variant, input: variant.generationInput };
  }
}

async function routingState(
  db: Database,
  batch: Batch,
  environment: NodeJS.ProcessEnv,
  requested?: ProviderId,
) {
  const stored = batch.routerState ?? { batchProvider: batch.primaryProvider };
  const state: ProviderState = {
    ...stored,
    batchProvider: requested ?? stored.batchProvider,
    fallbackProvider: requested ? undefined : batch.fallbackProvider ?? undefined,
    budgets: {},
    maxRetries: 2,
    baseDelayMs: 2_000,
  };
  const settings = new Map<ProviderId, ProviderSettings>();
  const vision = await loadProviderSettings(db, batch.visionProvider, environment);
  const visionBudget = await getProviderBudget(db, batch.visionProvider);
  const qcMicros = usdToMicros(vision.estimatedVisionCostUsd);
  for (const provider of new Set([batch.primaryProvider, batch.fallbackProvider, requested])) {
    if (!provider) continue;
    const config =
      provider === vision.id ? vision : await loadProviderSettings(db, provider, environment);
    settings.set(provider, config);
    if (!config.enabled || !vision.enabled) continue;
    const budget = provider === vision.id ? visionBudget : await getProviderBudget(db, provider);
    const [[, imageMicros], qc] = variantCostByProvider(
      provider,
      vision.id,
      usdToMicros(config.estimatedImageCostUsd),
      qcMicros,
    );
    state.budgets[provider] = {
      capMicros: budget.capMicros ?? Number.MAX_SAFE_INTEGER,
      spentMicros: budget.spentMicros + budget.reservedMicros,
      estimatedCallCostMicros: imageMicros,
    };
    if (qc && !fitsBudget(visionBudget, qc[1])) {
      state.budgets[provider] = {
        capMicros: 0,
        spentMicros: 0,
        estimatedCallCostMicros: imageMicros,
      };
    }
  }
  return { state, settings, vision };
}

async function persistRoute(
  tx: BatchTransaction,
  batch: Batch,
  state: ProviderState,
  decision: ProviderDecision,
) {
  if (!decision.batchSwitch && !decision.disableProvider) return;
  const disabled = new Set(state.disabledProviders);
  if (decision.disableProvider) disabled.add(decision.disableProvider);
  const routerState = {
    batchProvider: decision.batchSwitch?.to ?? batch.routerState?.batchProvider ?? batch.primaryProvider,
    disabledProviders: [...disabled],
  };
  await tx.update(batches).set({ routerState }).where(eq(batches.id, batch.id));
  if (decision.batchSwitch) {
    await tx
      .insert(batchEvents)
      .values({ batchId: batch.id, type: "provider_switch", ...decision.batchSwitch });
  }
}

async function finishVariant(
  tx: BatchTransaction,
  batchId: string,
  variantId: string,
  status: "review" | "failed" | "canceled",
) {
  await tx.update(variants).set({ status }).where(eq(variants.id, variantId));
  const remaining = await tx.query.variants.findFirst({
    columns: { id: true },
    where: (table, { and, eq, inArray }) =>
      and(eq(table.batchId, batchId), inArray(table.status, ["queued", "running"])),
  });
  if (remaining) return;
  const reviewable = await tx.query.variants.findFirst({
    columns: { id: true },
    where: (table, { and, eq, inArray }) =>
      and(eq(table.batchId, batchId), inArray(table.status, ["review", "completed"])),
  });
  await tx
    .update(batches)
    .set({ status: reviewable ? "completed" : "failed" })
    .where(and(eq(batches.id, batchId), ne(batches.status, "canceled")));
}

function generationHistory(tx: BatchTransaction, variantId: string) {
  return tx.query.attempts.findMany({
    where: (table, { and, eq, isNotNull }) =>
      and(eq(table.variantId, variantId), isNotNull(table.number)),
    orderBy: (table, { desc }) => [desc(table.number)],
  });
}

function generationKind(variant: Variant, latest?: Attempt) {
  if (variant.generationInput?.regeneration) return "regeneration";
  if (variant.status === "running" && latest) return latest.kind;
  return variant.selectedAttemptId ? "regeneration" : "initial";
}

function qcJobId(variant: Variant) {
  return variant.generationInput?.qcJobId ??
    (variant.generationInput?.regeneration ? undefined : variant.selectedAttemptId);
}

function cycleAttempts(variant: Variant, history: Attempt[]) {
  const regeneration = variant.generationInput?.regeneration;
  return regeneration
    ? history.filter(({ number }) => number !== null && number > regeneration.afterAttemptNumber)
    : history;
}

async function recordReviewRefusal(
  tx: BatchTransaction,
  variant: Variant,
  reason: string,
) {
  const input = variant.generationInput;
  if (!input?.regeneration) return;
  await tx.update(variants).set({
    generationInput: { ...input, regeneration: { ...input.regeneration, refusal: reason } },
  }).where(eq(variants.id, variant.id));
}

function guardBatchCall(
  payload: BatchJobPayload,
  job: Job,
  queue: Queue,
  attemptId: string,
): BatchSpendGuard {
  return async (tx, status) => {
    const variant = await tx.query.variants.findFirst({
      where: (table, { and, eq }) =>
        and(eq(table.id, payload.variantId), eq(table.batchId, payload.batchId)),
    });
    if (variant?.status !== "running") return false;
    const generation = queue === "generate-variant";
    if ((generation ? variant.generationJobId : qcJobId(variant)) !== job.id) return false;
    if (status === "paused") {
      await tx
        .update(variants)
        .set({
          status: "queued",
          ...(!generation && variant.generationInput && {
            generationInput: { ...variant.generationInput, qcJobId: job.id },
          }),
        })
        .where(eq(variants.id, variant.id));
      return false;
    }
    if (status === "canceled") {
      if (generation) {
        await tx.update(attempts).set({ status: "failed" }).where(eq(attempts.id, attemptId));
      }
      await finishVariant(
        tx,
        payload.batchId,
        variant.id,
        variant.selectedAttemptId ? "review" : "canceled",
      );
      return false;
    }
    return true;
  };
}

function prepareGeneration({ db, environment }: Services, payload: BatchJobPayload, job: Job) {
  return db.transaction(async (tx) => {
    const context = await lockBatchVariant(tx, payload);
    if (!context || context.variant.generationJobId !== job.id) return;
    const { batch, variant, input } = context;
    const regeneration = input.regeneration;
    if (
      regeneration?.request.requestId !== payload.regeneration?.requestId ||
      regeneration?.request.option !== payload.regeneration?.option
    ) return;
    if (variant.status === "queued" && (batch.status === "paused" || batch.status === "canceled"))
      return;
    const history = await generationHistory(tx, variant.id);
    const kind = generationKind(variant, history[0]);
    const latest = cycleAttempts(variant, history).find((attempt) => attempt.kind === kind);
    if (latest?.status === "succeeded") return;
    if (latest?.status === "running") {
      if (variant.status === "queued") {
        await tx.update(variants).set({ status: "running" }).where(eq(variants.id, variant.id));
      }
      const settings = await loadProviderSettings(tx, latest.provider, environment);
      const vision = await loadProviderSettings(tx, batch.visionProvider, environment);
      return { ...context, attempt: latest, settings, vision };
    }
    if (batch.status === "paused") {
      // Older retries may still have a running variant even though their call has ended.
      await tx.update(variants).set({ status: "queued" }).where(eq(variants.id, variant.id));
      return;
    }
    if (batch.status === "canceled") {
      await finishVariant(tx, batch.id, variant.id, variant.selectedAttemptId ? "review" : "canceled");
      return;
    }
    const { state, settings, vision } = await routingState(tx, batch, environment, regeneration?.provider);
    const nextProvider = latest?.nextProvider;
    const provider =
      nextProvider === batch.primaryProvider
        ? state.batchProvider
        : (nextProvider ?? state.batchProvider);
    const route = decide(state, { type: "beforeCall", provider });
    await persistRoute(tx, batch, state, route);
    if (route.action === "stop") {
      await tx.insert(batchEvents).values({
        batchId: batch.id,
        type: "provider_refused",
        from: provider,
        to: route.provider,
        reason: route.reason,
      });
      await recordReviewRefusal(tx, variant, route.reason);
      await finishVariant(
        tx,
        batch.id,
        variant.id,
        variant.selectedAttemptId ? "review" : "failed",
      );
      return { stopped: route.reason };
    }
    const config = settings.get(route.provider);
    if (!config) throw new Error("The batch route selected a provider without settings");
    const [attempt] = await tx
      .insert(attempts)
      .values({
        variantId: variant.id,
        provider: route.provider,
        model: config.imageModel,
        estimatedCostUsd: config.estimatedImageCostUsd,
        kind,
        number: (history[0]?.number ?? 0) + 1,
      })
      .returning();
    const alternate = regeneration?.reference;
    await tx.update(variants).set({
      status: "running",
      ...(alternate && {
        generationInput: {
          ...input,
          usedReferenceIds: [...new Set([...(input.usedReferenceIds ?? []), variant.referenceId, alternate.id])],
        },
      }),
    }).where(eq(variants.id, variant.id));
    if (batch.status === "queued") {
      await tx.update(batches).set({ status: "running" }).where(eq(batches.id, batch.id));
    }
    return { ...context, attempt, settings: config, vision };
  });
}

async function recordGenerationFailure(
  { db, environment }: Services,
  payload: BatchJobPayload,
  job: Job,
  attempt: Attempt,
  error: Error,
  durationMs: number,
) {
  const kind = getProviderErrorKind(error);
  if (!kind) throw error;
  return db.transaction(async (tx) => {
    const context = await lockBatchVariant(tx, payload);
    if (!context || context.variant.generationJobId !== job.id) return;
    const current = await tx.query.attempts.findFirst({
      where: (table, { eq }) => eq(table.id, attempt.id),
    });
    if (current?.status !== "running") return;
    await releaseQcHold(tx, attempt.id);
    const { batch, variant } = context;
    const provider = attempt.provider;
    const typed = providerErrorSchema.safeParse(kind);
    let route: ProviderDecision = { action: "stop", provider, reason: kind };
    if (batch.status !== "canceled") {
      const regeneration = variant.generationInput?.regeneration;
      const { state } = await routingState(tx, batch, environment, regeneration?.provider);
      if (typed.success) {
        const earlier = await tx.query.attempts.findMany({
          columns: { id: true },
          where: (table, { and, eq, gt, inArray, lt }) =>
            and(
              eq(table.variantId, variant.id),
              eq(table.kind, attempt.kind),
              eq(table.provider, provider),
              lt(table.number, attempt.number!),
              regeneration ? gt(table.number, regeneration.afterAttemptNumber) : undefined,
              inArray(table.errorCode, ["RateLimited", "Transient"]),
            ),
        });
        route = decide(state, {
          type: "failure",
          provider,
          error: typed.data,
          retriesUsed: earlier.length,
        });
      } else if (kind === "BudgetCapReached") {
        const budget = state.budgets[provider];
        if (budget && budget.capMicros !== Number.MAX_SAFE_INTEGER) {
          budget.spentMicros = Math.max(
            budget.spentMicros,
            budget.capMicros - budget.estimatedCallCostMicros + 1,
          );
        }
        route = decide(state, { type: "beforeCall", provider });
        if (route.action === "call") route = { action: "stop", provider, reason: kind };
      }
      await persistRoute(tx, batch, state, route);
    }
    await tx
      .update(attempts)
      .set({
        status: "failed",
        errorCode: kind,
        errorMessage: error.message,
        durationMs,
        nextProvider: route.action === "stop" ? null : route.provider,
      })
      .where(eq(attempts.id, attempt.id));
    if (route.action === "stop") {
      if (variant.generationInput?.regeneration && batch.status !== "canceled") {
        await recordReviewRefusal(tx, variant, route.reason);
        await tx.insert(batchEvents).values({
          batchId: batch.id,
          type: "provider_refused",
          from: provider,
          to: route.provider,
          reason: route.reason,
        });
      }
      await finishVariant(
        tx,
        batch.id,
        variant.id,
        variant.selectedAttemptId ? "review" : "failed",
      );
    } else {
      await tx.update(variants).set({ status: "queued" }).where(eq(variants.id, variant.id));
    }
    return route;
  });
}

async function loadImages(brandId: string, environment: NodeJS.ProcessEnv, keys: string[]) {
  const storage = createStorage(brandId, environment);
  try {
    const images = [];
    for (const key of keys) {
      const image = providerImageSchema.parse(await storage.get(key));
      const { format } = await sharp(image.bytes).metadata();
      if (image.contentType !== `image/${format}`) {
        throw new Error("Stored image does not match its content type");
      }
      images.push(image);
    }
    return images;
  } finally {
    storage.close();
  }
}

async function generateVariant(services: Services, payload: BatchJobPayload, job: Job) {
  const { db, environment, registry, boss, ownerBatchId } = services;
  for (;;) {
    job.signal?.throwIfAborted();
    const prepared = await prepareGeneration(services, payload, job);
    if (!prepared || "stopped" in prepared) return prepared;
    const { variant, batch, input, attempt, settings, vision } = prepared;
    const alternate = input.regeneration?.reference;
    const started = performance.now();
    let result;
    try {
      result = await withSpend(db, {
        jobId: job.id,
        attempt: attempt.number!,
        provider: attempt.provider,
        model: attempt.model,
        estimatedCostUsd: attempt.estimatedCostUsd,
        operation: "generate-variant",
        batchId: batch.id,
        attemptId: attempt.id,
        replayable: (environment.PROVIDER_MODE ?? "fake") === "fake",
        signal: job.signal,
        guard: guardBatchCall(payload, job, "generate-variant", attempt.id),
        acquireSlot: () => registry.acquireSlot(settings, job.signal),
        qc: {
          jobId: attempt.id,
          attempt: 1,
          attemptId: attempt.id,
          batchId: batch.id,
          provider: vision.id,
          operation: "qc-variant",
          model: vision.visionModel,
          estimatedCostUsd: vision.estimatedVisionCostUsd,
        },
        prepare: async () => {
          const inputImages = await loadImages(batch.brandId, environment, [
            input.productImageKey,
            alternate?.imageKey ?? input.referenceImageKey,
          ]);
          return async (context) => {
            const generated = generatedImageSchema.safeParse(
              await registry
                .getAdapter({
                  ...settings,
                  imageModel: context.model,
                  estimatedImageCostUsd: context.estimatedCostUsd,
                })
                .generate(
                  {
                    inputImages,
                    prompt: alternate?.promptSnapshot ?? variant.promptSnapshot,
                    size: "4:5",
                  },
                  context,
                ),
            );
            if (!generated.success)
              throw new InvalidOutput("Invalid generated image", { cause: generated.error });
            let bytes: Buffer<ArrayBuffer>;
            try {
              bytes = await sharp(generated.data.image.bytes)
                .rotate()
                .resize(1080, 1350, { fit: "cover" })
                .png()
                .toBuffer();
            } catch (cause) {
              throw new InvalidOutput("The generated image could not be cropped", { cause });
            }
            context.signal?.throwIfAborted();
            const storage = createStorage(batch.brandId, environment);
            try {
              const output = await storage.putImage({
                key: objectKey(batch.brandId, "variants", variant.id, `${randomUUID()}.png`),
                bytes,
                contentType: "image/png",
              });
              return { output, model: generated.data.model, durationMs: generated.data.durationMs };
            } finally {
              storage.close();
            }
          };
        },
      });
    } catch (error) {
      if (error instanceof BatchSpendBlocked) throw error;
      job.signal?.throwIfAborted();
      if (!(error instanceof Error)) throw error;
      const route = await recordGenerationFailure(
        services,
        payload,
        job,
        attempt,
        error,
        Math.round(performance.now() - started),
      );
      if (route?.action === "retry") throw error; // pg-boss supplies exponential backoff.
      if (route?.action === "fallback" || route?.action === "switch") continue;
      return route && { stopped: route.reason };
    }

    await db.transaction(async (tx) => {
      const current = await lockBatchVariant(tx, payload);
      if (current?.variant.generationJobId !== job.id) return;
      const updated = await tx
        .update(attempts)
        .set({ ...result, status: "succeeded" })
        .where(and(eq(attempts.id, attempt.id), eq(attempts.status, "running")))
        .returning({ id: attempts.id });
      if (!updated.length) return;
      await tx
        .update(variants)
        .set({
          selectedAttemptId: attempt.id,
          ...(current.input.regeneration && {
            generationInput: {
              ...current.input,
              qcJobId: attempt.id,
              referenceImageKey: alternate?.imageKey ?? current.input.referenceImageKey,
              qcPrompt: alternate?.qcPrompt ?? current.input.qcPrompt,
            },
          }),
          ...(alternate && {
            referenceId: alternate.id,
            promptSnapshot: alternate.promptSnapshot,
            plannerReasons: alternate.plannerReasons,
          }),
        })
        .where(eq(variants.id, variant.id));
      await enqueueBatchJob(tx, boss, "qc-variant", payload, attempt.id, !!ownerBatchId);
    });
    return { attemptId: attempt.id };
  }
}

async function qcVariant(
  { db, environment, registry, boss, evaluation, ownerBatchId }: Services,
  payload: BatchJobPayload,
  job: Job,
) {
  const context = await db.transaction((tx) => lockBatchVariant(tx, payload));
  if (
    !context ||
    qcJobId(context.variant) !== job.id ||
    !context.variant.selectedAttemptId ||
    context.variant.status !== "running"
  )
    return;
  const { batch, variant, input } = context;
  const attempt = await db.query.attempts.findFirst({
    where: eq(attempts.id, context.variant.selectedAttemptId),
  });
  if (!attempt?.output || attempt.variantId !== variant.id) return;
  const output = attempt.output;
  const settings = await loadProviderSettings(db, batch.visionProvider, environment);
  const latest = await latestQcSpend(db, attempt.id);
  const failure = spendFailureSchema.safeParse(latest?.outcome);
  const number = latest
    ? latest.attempt +
      Number(failure.success && isRetryable(failure.data.kind) && latest.attempt < maxJobAttempts)
    : 1;
  const qc = qcResultSchema.parse(
    await withSpend(db, {
      jobId: job.id,
      attempt: number,
      attemptId: attempt.id,
      batchId: batch.id,
      provider: batch.visionProvider,
      operation: "qc-variant",
      model: settings.visionModel,
      estimatedCostUsd: settings.estimatedVisionCostUsd,
      replayable: (environment.PROVIDER_MODE ?? "fake") === "fake",
      signal: job.signal,
      guard: guardBatchCall(payload, job, "qc-variant", attempt.id),
      acquireSlot: () => registry.acquireSlot(settings, job.signal),
      prepare: async () => {
        const images = await loadImages(batch.brandId, environment, [
          input.productImageKey,
          output.key,
        ]);
        return async (call) => {
          const result = qcResultSchema.safeParse(
            await registry
              .getAdapter({
                ...settings,
                visionModel: call.model,
                estimatedVisionCostUsd: call.estimatedCostUsd,
              })
              .analyze({ images, prompt: input.qcPrompt, schema: qcResultSchema }, call),
          );
          if (!result.success)
            throw new InvalidOutput("Invalid variant QC result", { cause: result.error });
          return result.data;
        };
      },
    }),
  );

  await db.transaction(async (tx) => {
    const current = await lockBatchVariant(tx, payload);
    if (!current || qcJobId(current.variant) !== job.id || current.variant.status !== "running")
      return;
    const saved = await tx
      .insert(qcResults)
      .values({
        attemptId: attempt.id,
        status: qc.passed ? "passed" : "failed",
        details: qc,
      })
      .onConflictDoNothing({ target: qcResults.attemptId })
      .returning({ id: qcResults.id });
    if (!saved.length) return;
    if (
      current.batch.status !== "canceled" &&
      !evaluation?.retry &&
      hasQcMismatch(qc) &&
      afterVariantQc(qc.passed, attempt.kind === "regeneration") === "regenerate"
    ) {
      const nextJobId = regenerationJobId(variant.id);
      await tx
        .update(variants)
        .set({
          generationJobId: nextJobId,
          status: "queued",
          promptSnapshot: composeQcRetryPrompt(current.variant.promptSnapshot, qc),
          generationInput: { ...current.input, qcJobId: undefined },
        })
        .where(eq(variants.id, variant.id));
      if (current.batch.status !== "paused") {
        await enqueueBatchJob(tx, boss, "generate-variant", payload, nextJobId, !!ownerBatchId);
      }
    } else {
      await finishVariant(tx, batch.id, variant.id, "review");
    }
  });
  return { attemptId: attempt.id };
}

export async function handleBatchJob(
  services: Services,
  name: Queue,
  payload: BatchJobPayload,
  job: Job,
) {
  const mode = services.environment.PROVIDER_MODE ?? "fake";
  if (services.ownerBatchId && (
    services.ownerBatchId !== payload.batchId || (mode !== "codex" && mode !== "fake")
  )) {
    throw new BillingError("The owner session is scoped to its selected batch");
  }
  if (services.ownerBatchId || (mode === "codex" && services.evaluation?.batchId === payload.batchId)) {
    const batch = await services.db.query.batches.findFirst({
      where: (table, { eq }) => eq(table.id, payload.batchId),
      columns: { primaryProvider: true, visionProvider: true, fallbackProvider: true },
    });
    if (batch?.primaryProvider !== "codex" || batch.visionProvider !== "codex" ||
        batch.fallbackProvider !== null || payload.regeneration?.option === "different_provider") {
      throw new BillingError("This batch requires Codex for image and vision with no fallback");
    }
  } else {
    assertBatchProvidersAuthorized(services.environment);
  }
  try {
    return await (name === "generate-variant"
      ? generateVariant(services, payload, job)
      : qcVariant(services, payload, job));
  } catch (error) {
    if (!(error instanceof BatchSpendBlocked)) throw error;
  }
}

export function assertBatchProvidersAuthorized(environment: NodeJS.ProcessEnv) {
  // Batch jobs carry no live owner authorization. ADR 0002 also bars unattended Codex.
  if ((environment.PROVIDER_MODE ?? "fake") !== "fake") {
    throw new BillingError("Batch providers are available in fake mode for this workflow");
  }
}

export async function finishFailedBatchJob(db: Database, name: Queue, id: string, data: unknown) {
  const payload = batchJobPayloadSchema.safeParse(data);
  if (!payload.success) return;
  await db.transaction(async (tx) => {
    const context = await lockBatchVariant(tx, payload.data);
    if (!context) return;
    const { batch, variant } = context;
    if (name === "generate-variant") {
      if (variant.generationJobId !== id) return;
      if (variant.status === "queued" && batch.status === "paused") return;
      const history = await generationHistory(tx, variant.id);
      const kind = generationKind(variant, history[0]);
      if (cycleAttempts(variant, history).some((attempt) => attempt.kind === kind && attempt.status === "succeeded"))
        return;
      await tx
        .update(attempts)
        .set({ status: "failed", errorCode: "JobFailed" })
        .where(and(eq(attempts.variantId, variant.id), eq(attempts.status, "running")));
      await recordReviewRefusal(tx, variant, "JobFailed");
    } else {
      if (qcJobId(variant) !== id || !variant.selectedAttemptId || variant.status !== "running") return;
      const latest = await latestQcSpend(tx, variant.selectedAttemptId);
      const failure = spendFailureSchema.safeParse(latest?.outcome);
      const saved = await tx
        .insert(qcResults)
        .values({
          attemptId: variant.selectedAttemptId,
          status: "failed",
          details: failure.success
            ? { errorCode: failure.data.kind, errorMessage: failure.data.message }
            : { errorCode: "QcUnavailable" },
        })
        .onConflictDoNothing({ target: qcResults.attemptId })
        .returning({ id: qcResults.id });
      if (!saved.length) return;
    }
    await finishVariant(tx, batch.id, variant.id, variant.selectedAttemptId ? "review" : "failed");
  });
}
