import { randomUUID } from "node:crypto";
import {
  composePrompt,
  composeQcPrompt,
  distributeBatchReferences,
  planVariants,
  providerIdSchema,
  renderVariantReasons,
  type GenerationPromptProfile,
} from "@ipig/core";
import { and, asc, count, eq, getTableColumns, inArray, isNotNull, sql } from "drizzle-orm";
import { fromDrizzle } from "pg-boss";
import { z } from "zod";
import type { Database } from "./index.ts";
import {
  batchJobPayloadSchema,
  hasOwnerBatchQueues,
  ownerBatchQueue,
  type BatchJobPayload,
  type BatchQueue,
  type createBoss,
} from "./jobs.ts";
import { getProviderBudget, usdToMicros } from "./ledger.ts";
import { listBatchEligibleProducts, listProductCategories } from "./product-queries.ts";
import { getBrand, listReferences, toBrandIdentity } from "./queries.ts";
import { listPlannerReferences, listReferenceShotRules } from "./reference-queries.ts";
import {
  attempts,
  batchEvents,
  batches,
  batchProducts,
  products,
  qcResults,
  spendLedger,
  variants,
} from "./schema.ts";

export type BatchTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Boss = ReturnType<typeof createBoss>;

export const batchSettingsSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(100),
    productIds: z
      .array(z.uuid())
      .nonempty()
      .refine((ids) => new Set(ids).size === ids.length),
    variantsPerProduct: z.coerce.number().int().min(1).max(6),
    primaryProvider: providerIdSchema,
    fallbackProvider: providerIdSchema.nullable(),
    visionProvider: providerIdSchema,
  })
  .refine(({ primaryProvider, fallbackProvider }) => primaryProvider !== fallbackProvider, {
    path: ["fallbackProvider"],
  });
type BatchSettings = z.output<typeof batchSettingsSchema>;

export async function getBatchPlanning(
  db: Database,
  brandId: string,
  count: number,
  selected?: string[],
) {
  const brand = await getBrand(db, brandId);
  if (!brand || brand.archivedAt) return;
  const eligible = await listBatchEligibleProducts(db, brandId);
  const selectedIds = selected && new Set(selected);
  const candidates = selectedIds ? eligible.filter(({ id }) => selectedIds.has(id)) : eligible;
  const references = await listPlannerReferences(db, brandId);
  const referenceRows = await listReferences(db, brandId);
  const library = new Map(referenceRows.map((reference) => [reference.id, reference]));
  const rules = await listReferenceShotRules(db);
  const identity = toBrandIdentity(brand);
  const shortlists = candidates.map((product) => ({
    product,
    plan: planVariants({
      product: product.observation,
      references,
      brand: identity,
      categoryRule: rules.find(({ category }) => category === product.confirmedCategory) ?? {
        category: product.confirmedCategory,
        shots: [],
      },
      variantCount: selectedIds ? 6 : count,
    }),
  }));
  const allocated = selectedIds && distributeBatchReferences(
    shortlists.map(({ plan }) => plan.variants.map(({ reference, reasons }) => ({
      id: reference.id,
      shotType: reference.recipe.shotType,
      reference,
      reasons,
    }))),
    count,
  );
  return {
    identity,
    referenceCount: references.length,
    untaggedReferenceCount: references.filter(({ categories }) => !categories.length).length,
    library,
    plans: allocated ? shortlists.map(({ product, plan }, index) => {
      const variants = allocated[index].map(({ reference, reasons }) => ({
        reference, reasons, whyPicked: renderVariantReasons(reasons),
      }));
      const warning = plan.warning?.code === "target_confirmation_required" ? plan.warning
        : variants.length < count
          ? { code: "insufficient_matches" as const, requested: count, available: variants.length }
          : undefined;
      return { product, plan: { variants, warning } };
    }) : shortlists,
  };
}

export async function enqueueBatchJob(
  tx: BatchTransaction,
  boss: Boss,
  queue: BatchQueue,
  payload: BatchJobPayload,
  id: string,
  ownerPresent = false,
) {
  const name = ownerPresent ? ownerBatchQueue(queue, payload.batchId) : queue;
  const queued = await boss.send(name, batchJobPayloadSchema.parse(payload), {
    ...batchJobOptions(payload, id),
    db: fromDrizzle(tx, sql),
  });
  if (!queued) throw new Error("The batch job could not be enqueued");
  return queued;
}

function batchJobOptions(payload: BatchJobPayload, id: string) {
  return {
    id,
    singletonKey: payload.regeneration?.requestId ?? payload.variantId,
    group: { id: payload.batchId },
  };
}

async function enqueueBatchGeneration(
  tx: BatchTransaction,
  boss: Boss,
  batchId: string,
  jobs: { id: string; generationJobId: string; regeneration?: BatchJobPayload["regeneration"] }[],
  ownerPresent = false,
) {
  const queue = ownerPresent ? ownerBatchQueue("generate-variant", batchId) : "generate-variant";
  const queued = await boss.insert(
    queue,
    jobs.map(({ id, generationJobId, regeneration }) => {
      const data = batchJobPayloadSchema.parse({ source: "batch", batchId, variantId: id, regeneration });
      return { ...batchJobOptions(data, generationJobId), data };
    }),
    { db: fromDrizzle(tx, sql), returnId: true },
  );
  if (queued?.length !== jobs.length) throw new Error("Some variants could not be enqueued");
}

export async function startPlannedBatch(
  db: Database,
  boss: Boss | null,
  brandId: string,
  batchId: string,
  settings: BatchSettings,
  options: { promptProfile?: GenerationPromptProfile } = {},
) {
  return db.transaction(async (tx) => {
    const existing = await getBrandBatch(tx, brandId, batchId);
    if (existing) return { id: existing.id };
    const planning = await getBatchPlanning(
      tx,
      brandId,
      settings.variantsPerProduct,
      settings.productIds,
    );
    if (!planning || planning.plans.length !== settings.productIds.length) {
      return { error: "ineligible" as const };
    }
    const plannedVariants = planning.plans.flatMap(({ product, plan }) =>
      plan.variants.map((variant, index) => {
        const reference = planning.library.get(variant.reference.id);
        if (!reference) throw new Error("A planned reference no longer exists");
        const id = randomUUID();
        // The adapter adds its own transport instructions, including Codex imagegen.
        const promptSnapshot = composePrompt(
          {
            product: product.observation, variant, brand: planning.identity, provider: "openai",
            batchColorPosition: settings.variantsPerProduct > 1 ? index + 1 : undefined,
          },
          options.promptProfile,
        );
        return {
          id,
          batchId,
          productId: product.id,
          referenceId: reference.id,
          position: index + 1,
          promptSnapshot,
          plannerReasons: variant.reasons,
          generationJobId: id,
          generationInput: {
            productImageKey: product.image.key,
            referenceImageKey: reference.image.key,
            qcPrompt: composeQcPrompt({ product: product.observation, promptSnapshot }),
          },
        };
      }),
    );
    if (!plannedVariants.length) return { error: "noMatches" as const };

    const [batch] = await tx
      .insert(batches)
      .values({
        id: batchId,
        brandId,
        name: settings.name,
        status: boss ? "queued" : "paused",
        variantsPerProduct: settings.variantsPerProduct,
        primaryProvider: settings.primaryProvider,
        fallbackProvider: settings.fallbackProvider,
        visionProvider: settings.visionProvider,
        routerState: { batchProvider: settings.primaryProvider },
      })
      .onConflictDoNothing({ target: batches.id })
      .returning({ id: batches.id });
    if (!batch) {
      const previous = await getBrandBatch(tx, brandId, batchId);
      return previous ? { id: previous.id } : { error: "ineligible" as const };
    }
    await tx.insert(batchProducts).values(
      settings.productIds.map((productId) => ({
        batchId,
        brandId,
        productId,
      })),
    );
    // Keep statement sizes bounded for catalog-wide batches.
    for (let index = 0; index < plannedVariants.length; index += 500) {
      const chunk = plannedVariants.slice(index, index + 500);
      await tx.insert(variants).values(chunk);
      if (boss) await enqueueBatchGeneration(tx, boss, batchId, chunk);
    }
    return batch;
  });
}

export const batchControlSchema = z.enum(["pause", "resume", "cancel"]);
export type BatchControl = z.infer<typeof batchControlSchema>;
type BatchStatus = typeof batches.$inferSelect.status;

export function getBatchControlStatus(status: BatchStatus, control: BatchControl) {
  const active = status === "queued" || status === "running";
  switch (control) {
    case "pause":
      return active || status === "paused" ? "paused" : undefined;
    case "resume":
      return status === "paused" ? "running" : active ? status : undefined;
    case "cancel":
      return active || status === "paused" || status === "canceled" ? "canceled" : undefined;
  }
}

export async function controlBatch(
  db: Database,
  getBoss: () => Promise<Boss>,
  brandId: string,
  id: string,
  control: BatchControl,
  ownerPresent = false,
) {
  return db.transaction(async (tx) => {
    const [batch] = await tx
      .select({ status: batches.status })
      .from(batches)
      .where(and(eq(batches.id, id), eq(batches.brandId, brandId)))
      .for("update");
    if (!batch) return false;
    if (control === "resume" && await hasOwnerBatchQueues(tx, id) !== ownerPresent) return false;
    const status = getBatchControlStatus(batch.status, control);
    if (!status) return false;
    if (status === batch.status) return true;

    const queued = and(eq(variants.batchId, id), eq(variants.status, "queued"));
    if (control === "cancel") {
      await tx
        .update(attempts)
        .set({ status: "failed" })
        .where(and(
          eq(attempts.status, "running"),
          inArray(attempts.variantId, tx.select({ id: variants.id }).from(variants).where(queued)),
        ));
      // A queued QC regeneration may already have a saved image for human review.
      await tx
        .update(variants)
        .set({
          status: sql`case when exists (
            select 1 from ${attempts}
            where ${attempts.id} = ${variants.selectedAttemptId}
              and ${attempts.output} is not null
            ) then 'review'::variant_status else 'canceled'::variant_status end`,
        })
        .where(queued);
    } else if (control === "resume") {
      // A paused delivery may still be completing in the queue. Fence it out with a new job ID.
      const qcJobs = await tx
        .update(variants)
        .set({
          status: "running",
          generationInput: sql`jsonb_set(${variants.generationInput}, '{qcJobId}', to_jsonb(gen_random_uuid()))`,
        })
        .where(and(queued, sql`${variants.generationInput}->>'qcJobId' is not null`))
        .returning({
          id: variants.id,
          jobId: sql<string>`${variants.generationInput}->>'qcJobId'`,
        });
      const jobs = await tx
        .update(variants)
        .set({ generationJobId: sql`gen_random_uuid()` })
        .where(and(queued, isNotNull(variants.generationInput)))
        .returning({
          id: variants.id,
          generationJobId: sql<string>`${variants.generationJobId}`,
          generationInput: variants.generationInput,
        });
      if (jobs.length || qcJobs.length) {
        const boss = await getBoss();
        for (let index = 0; index < jobs.length; index += 500) {
          await enqueueBatchGeneration(tx, boss, id, jobs.slice(index, index + 500).map(
            ({ id, generationJobId, generationInput }) => ({
              id, generationJobId, regeneration: generationInput?.regeneration?.request,
            }),
          ), ownerPresent);
        }
        for (const { id: variantId, jobId } of qcJobs) {
          await enqueueBatchJob(tx, boss, "qc-variant", { source: "batch", batchId: id, variantId }, jobId, ownerPresent);
        }
      }
    }
    await tx.update(batches).set({ status }).where(eq(batches.id, id));
    return true;
  });
}

export function listBrandBatchProgress(db: Database, brandId: string) {
  return db
    .select({
      id: batches.id,
      name: batches.name,
      status: batches.status,
      total: count(variants.id),
      running: count(sql`case when ${variants.status} = 'running' then ${variants.id} end`),
      settled: count(sql`case when ${variants.status} not in ('queued', 'running')
        then ${variants.id} end`),
    })
    .from(batches)
    .leftJoin(variants, eq(variants.batchId, batches.id))
    .where(eq(batches.brandId, brandId))
    .groupBy(batches.id)
    .orderBy(asc(batches.createdAt), asc(batches.id));
}

export async function getBatchSpend(db: Database, batchId: string) {
  const totals = await db
    .select({
      provider: spendLedger.provider,
      spent: sql<string>`sum(coalesce(${spendLedger.actualCostUsd}, ${spendLedger.estimatedCostUsd}))::text`,
    })
    .from(spendLedger)
    .where(and(eq(spendLedger.batchId, batchId), eq(spendLedger.status, "recorded")))
    .groupBy(spendLedger.provider);
  const spend = [];
  for (const provider of providerIdSchema.options) {
    const budget = await getProviderBudget(db, provider);
    spend.push({
      provider,
      batchMicros: usdToMicros(totals.find((total) => total.provider === provider)?.spent ?? "0"),
      ...budget,
    });
  }
  return spend;
}

const qcSpendError = z.object({ kind: z.string().min(1), message: z.string() });

export async function getBatchQcErrors(db: Database, batchId: string) {
  const rows = await db
    .select({
      id: spendLedger.id,
      attemptId: spendLedger.attemptId,
      provider: spendLedger.provider,
      at: spendLedger.updatedAt,
      outcome: spendLedger.outcome,
    })
    .from(spendLedger)
    .where(
      and(
        eq(spendLedger.batchId, batchId),
        eq(spendLedger.operation, "qc-variant"),
        sql`${spendLedger.outcome}->>'ok' = 'false'`,
      ),
    );
  return rows.flatMap(({ outcome, ...row }) => {
    const error = qcSpendError.safeParse(outcome);
    return error.success ? [{ ...row, ...error.data }] : [];
  });
}

export async function getBrandBatch(db: Database, brandId: string, id: string) {
  const [batch] = await db
    .select()
    .from(batches)
    .where(and(eq(batches.id, id), eq(batches.brandId, brandId)));
  return batch;
}

export async function getBatchDetails(db: Database, brandId: string, id: string) {
  const batch = await getBrandBatch(db, brandId, id);
  if (!batch) return;
  const rows = await db
    .select({
      ...getTableColumns(variants),
      sku: products.sku,
      productThumbnailKey: sql<string>`${products.image}->'thumbnail'->>'key'`,
    })
    .from(variants)
    .innerJoin(products, and(eq(products.id, variants.productId), eq(products.brandId, brandId)))
    .where(eq(variants.batchId, id))
    .orderBy(asc(products.sku), asc(variants.position));
  const history = rows.length
    ? await db
        .select({ attempt: attempts, qc: qcResults })
        .from(attempts)
        .leftJoin(qcResults, eq(qcResults.attemptId, attempts.id))
        .where(
          inArray(
            attempts.variantId,
            rows.map((variant) => variant.id),
          ),
        )
        .orderBy(asc(attempts.number), asc(attempts.createdAt))
    : [];
  const events = await db
    .select()
    .from(batchEvents)
    .where(eq(batchEvents.batchId, id))
    .orderBy(asc(batchEvents.at));
  const categoryNames = new Map(
    (await listProductCategories(db)).map(({ slug, nameAr }) => [slug, nameAr]),
  );
  const byVariant = new Map<string, typeof history>();
  for (const entry of history) {
    const items = byVariant.get(entry.attempt.variantId) ?? [];
    items.push(entry);
    byVariant.set(entry.attempt.variantId, items);
  }
  return {
    batch,
    events,
    variants: rows.map((variant) => {
      const match = variant.plannerReasons.find((reason) => reason.code === "category_match");
      return {
        ...variant,
        categoryName: match && categoryNames.get(match.values.category),
        history: byVariant.get(variant.id) ?? [],
      };
    }),
  };
}
