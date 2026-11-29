import { productAnalysisJobSchema, styleRecipeSchema } from "@ipig/core";
import type { Database } from "@ipig/db";
import {
  jobConcurrency,
  jobNameSchema,
  jobPayloadSchemas,
  jobRetryLimit,
  terminalJobQueue,
  type createBoss,
  type JobName,
} from "@ipig/db/jobs";
import { latestJobSpend, reconcileReservations, releaseJobReservations } from "@ipig/db/ledger";
import { failProductAnalysis } from "@ipig/db/product-queries";
import {
  createProviderRegistry,
  getProviderErrorKind,
  isRetryable,
  loadProviderSettings,
  spendFailureSchema,
  withSpend,
  type ProviderImage,
} from "@ipig/providers";
import { z } from "zod";
import { analyzeProduct } from "./handlers/products.ts";

const fixtureImages: ProviderImage[] = [
  {
    bytes: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC",
      "base64",
    ),
    contentType: "image/png",
  },
];

const visionJobs = {
  "extract-recipe": {
    schema: styleRecipeSchema,
    fixture: () => ({ shotType: "flat-lay", composition: "Centered", lighting: "Soft" }),
  },
  "suggest-category": {
    schema: z.object({ category: z.string().min(1), confidence: z.number().min(0).max(1) }),
    fixture: () => ({ category: "ring", confidence: 0.95 }),
  },
  "analyze-product": {
    schema: z.object({ description: z.string().min(1) }),
    fixture: () => ({ description: "A polished ring with a single stone" }),
  },
  "qc-variant": {
    schema: z.object({ passed: z.boolean(), score: z.int().min(0).max(100) }),
    fixture: (passed: boolean) => ({ passed, score: passed ? 95 : 30 }),
  },
};
const visionJobName = jobNameSchema.exclude(["generate-variant"]);
const maxAttempts = jobRetryLimit + 1;
type WorkJob = { id: string; data: unknown; signal: AbortSignal };

export function createJobHandler(db: Database, environment: NodeJS.ProcessEnv = process.env) {
  const registry = createProviderRegistry(environment, ({ prompt, qcPassed }) =>
    visionJobs[visionJobName.parse(prompt)].fixture(qcPassed),
  );

  return async function handleJob(
    name: JobName,
    job: { id: string; data: unknown; signal?: AbortSignal },
  ) {
    const payload = jobPayloadSchemas[name].parse(job.data);
    const { provider } = payload;
    const latest = await latestJobSpend(db, job.id, maxAttempts);
    const failure = spendFailureSchema.safeParse(latest?.outcome);
    const attempt = latest
      ? latest.attempt +
        Number(failure.success && isRetryable(failure.data.kind) && latest.attempt < maxAttempts)
      : 1;
    const settings = await loadProviderSettings(db, provider);
    const imageJob = name === "generate-variant";
    const call = {
      jobId: job.id,
      attempt,
      provider,
      operation: name,
      model: imageJob ? settings.imageModel : settings.visionModel,
      estimatedCostUsd: imageJob ? settings.estimatedImageCostUsd : settings.estimatedVisionCostUsd,
      signal: job.signal,
      acquireSlot: () => registry.acquireSlot(settings, job.signal),
    };

    if (name === "analyze-product" && payload.source === "product") {
      return analyzeProduct(db, payload, call, settings, registry, environment);
    }

    if (imageJob) {
      return withSpend(db, {
        ...call,
        execute: async (context) => {
          const adapter = registry.getAdapter({
            ...settings,
            imageModel: context.model,
            estimatedImageCostUsd: context.estimatedCostUsd,
          });
          const { model, estimatedCostUsd, durationMs } = await adapter.generate(
            {
              inputImages: fixtureImages,
              prompt:
                "Render a portrait 4:5 placeholder. Preserve the product's shape, stones, setting, chain type and metal color. Do not add text or logos.",
              size: "4:5",
            },
            context,
          );
          return { model, estimatedCostUsd, durationMs };
        },
      });
    }

    const schema: z.ZodType = visionJobs[name].schema;
    return withSpend(db, {
      ...call,
      execute: (context) => {
        const adapter = registry.getAdapter({
          ...settings,
          visionModel: context.model,
          estimatedVisionCostUsd: context.estimatedCostUsd,
        });
        return adapter.analyze({ images: fixtureImages, prompt: name, schema }, context);
      },
    });
  };
}

export async function registerJobWorkers(
  boss: ReturnType<typeof createBoss>,
  db: Database,
  environment: NodeJS.ProcessEnv = process.env,
) {
  const handleJob = createJobHandler(db, environment);
  await reconcileReservations(db);
  await boss.work(terminalJobQueue, { includeMetadata: true }, async ([job]) => {
    if (!job.sourceId) return;
    await releaseJobReservations(db, job.sourceId);
    if (job.sourceName === "analyze-product") {
      const payload = productAnalysisJobSchema.safeParse(job.data);
      if (payload.success) await failProductAnalysis(db, payload.data, job.sourceId);
    }
  });
  await Promise.all(
    jobNameSchema.options.map((name) =>
      boss.work(
        name,
        {
          localConcurrency: jobConcurrency[name],
          perJobResults: true,
          ...(name === "analyze-product" && { batchSize: 4, burstWhenBatchFull: true }),
        },
        async (jobs: WorkJob[]) => {
          const results = [];
          for (const job of jobs) {
            try {
              const output = await handleJob(name, job);
              results.push({ id: job.id, status: "completed" as const, output });
            } catch (error) {
              const kind = getProviderErrorKind(error);
              if (!kind && !(error instanceof z.ZodError) && !job.signal.aborted) {
                console.error(`Job ${job.id} failed:`, error);
              }
              const terminal =
                error instanceof z.ZodError || (kind !== undefined && !isRetryable(kind));
              results.push({
                id: job.id,
                status: terminal ? ("deadletter" as const) : ("failed" as const),
                output: { kind: kind ?? (terminal ? "InvalidPayload" : "JobFailed") },
              });
            }
          }
          return results;
        },
      ),
    ),
  );
}
