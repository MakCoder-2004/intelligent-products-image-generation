import { envSchema, productAnalysisJobSchema, styleRecipeSchema } from "@ipig/core";
import type { Database } from "@ipig/db";
import {
  batchQueueFromName,
  canvasEditJobPayloadSchema,
  exportZipJobPayloadSchema,
  jobConcurrency,
  jobNameSchema,
  jobPayloadSchemas,
  jobRetryLimit,
  terminalJobQueue,
  templateJobPayloadSchema,
  workerJobNameSchema,
  type createBoss,
  type JobName,
} from "@ipig/db/jobs";
import { failCanvasEdit } from "@ipig/db/canvas-queries";
import { failTemplateItem } from "@ipig/db/template-queries";
import { latestJobSpend, reconcileReservations, releaseJobReservations } from "@ipig/db/ledger";
import { failProductAnalysis } from "@ipig/db/product-queries";
import {
  BillingError,
  createProviderRegistry,
  getProviderErrorKind,
  isRetryable,
  loadProviderSettings,
  spendFailureSchema,
  withSpend,
  type ProviderImage,
  type ProviderSettings,
} from "@ipig/providers";
import { readDevProviderInputs } from "@ipig/providers/fixtures/dev-inputs";
import { createDevOpenAIProvider } from "@ipig/providers/fixtures/dev-openai";
import { z } from "zod";
import { saveDevProviderPreview } from "./dev-provider-preview.ts";
import { finishFailedBatchJob, handleBatchJob } from "./handlers/batches.ts";
import { handleCanvasEdit } from "./handlers/canvas-edits.ts";
import { analyzeProduct } from "./handlers/products.ts";
import { extractReferenceRecipe, finishFailedReferenceJob } from "./handlers/references.ts";
import { handleTemplate } from "./handlers/templates.ts";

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

export function createJobHandler(
  db: Database,
  environment: NodeJS.ProcessEnv = process.env,
  boss?: ReturnType<typeof createBoss>,
  evaluation?: { batchId: string; retry: boolean },
  ownerBatchId?: string,
) {
  const mode = envSchema.shape.PROVIDER_MODE.parse(environment.PROVIDER_MODE);
  const fake = mode === "fake";
  const devInputs = () => fake ? Promise.resolve(fixtureImages) : readDevProviderInputs();
  const registry = createProviderRegistry(environment, ({ prompt, qcPassed }) =>
    visionJobs[visionJobName.parse(prompt)].fixture(qcPassed),
  );

  return async function handleJob(
    name: JobName,
    job: { id: string; data: unknown; signal?: AbortSignal },
  ) {
    if (name === "export-zip") {
      const { exportId } = exportZipJobPayloadSchema.parse(job.data);
      const { buildExportZip } = await import("./export/zip.ts");
      return buildExportZip(db, exportId, environment, job.signal);
    }
    if (name === "apply-template") {
      const { applicationId } = templateJobPayloadSchema.parse(job.data);
      return handleTemplate({ db, registry, environment }, applicationId, job);
    }
    if (name === "canvas-ai-edit") {
      const payload = canvasEditJobPayloadSchema.parse(job.data);
      return handleCanvasEdit({ db, registry, environment }, payload.designId, job);
    }
    const payload = jobPayloadSchemas[name].parse(job.data);
    if (payload.source === "batch") {
      if (!boss || (name !== "generate-variant" && name !== "qc-variant")) {
        throw new Error("Batch jobs need a batch queue");
      }
      return handleBatchJob({ db, boss, registry, environment, evaluation, ownerBatchId }, name, payload, job);
    }
    const { provider } = payload;
    const latest = await latestJobSpend(db, job.id, maxAttempts);
    const failure = spendFailureSchema.safeParse(latest?.outcome);
    const attempt = latest
      ? latest.attempt +
        Number(failure.success && isRetryable(failure.data.kind) && latest.attempt < maxAttempts)
      : 1;
    const settings = await loadProviderSettings(db, provider, environment);
    const imageJob = name === "generate-variant";
    const getAdapter = (settings: ProviderSettings) => {
      if (fake) return registry.getAdapter(settings);
      if (provider === "openai") {
        return createDevOpenAIProvider(settings, imageJob ? null : visionJobs[name].fixture(true));
      }
      if (mode !== "real") throw new BillingError("Dev jobs require real mode to use Codex CLI");
      return registry.getAdapter(settings);
    };
    const call = {
      jobId: job.id,
      attempt,
      provider,
      operation: name,
      model: imageJob ? settings.imageModel : settings.visionModel,
      estimatedCostUsd: imageJob ? settings.estimatedImageCostUsd : settings.estimatedVisionCostUsd,
      replayable: fake,
      signal: job.signal,
      acquireSlot: () => registry.acquireSlot(settings, job.signal),
    };

    if (name === "analyze-product" && payload.source === "product") {
      return analyzeProduct(db, payload, call, settings, registry, environment);
    }
    if (name === "extract-recipe" && payload.source === "reference") {
      return extractReferenceRecipe(db, registry, settings, call, payload);
    }

    if (imageJob) {
      return withSpend(db, {
        ...call,
        execute: async (context) => {
          const adapter = getAdapter({
            ...settings,
            imageModel: context.model,
            estimatedImageCostUsd: context.estimatedCostUsd,
          });
          const { image, ...result } = await adapter.generate(
            {
              inputImages: await devInputs(),
              prompt:
                "Stage the product from the first image in the style of the second image when supplied. Preserve the product's shape, stones, setting, chain type and metal color. Use portrait 4:5. Do not add text or logos.",
              size: "4:5",
            },
            context,
          );
          const previewKey = fake ? undefined : await saveDevProviderPreview(job.id, image, environment);
          return { ...result, ...(previewKey && { previewKey }) };
        },
      });
    }

    const schema: z.ZodType = visionJobs[name].schema;
    return withSpend(db, {
      ...call,
      execute: async (context) => {
        const adapter = getAdapter({
          ...settings,
          visionModel: context.model,
          estimatedVisionCostUsd: context.estimatedCostUsd,
        });
        return adapter.analyze({ images: await devInputs(), prompt: name, schema }, context);
      },
    });
  };
}

export async function registerJobWorkers(
  boss: ReturnType<typeof createBoss>,
  db: Database,
  environment: NodeJS.ProcessEnv = process.env,
) {
  const handleJob = createJobHandler(db, environment, boss);
  await reconcileReservations(db);
  await boss.work(terminalJobQueue, { includeMetadata: true }, async ([job]) => {
    if (!job.sourceId) return;
    if (job.sourceName === "extract-recipe") await finishFailedReferenceJob(db, job.sourceId, job.data);
    await releaseJobReservations(db, job.sourceId);
    const batchQueue = batchQueueFromName(job.sourceName);
    if (batchQueue) await finishFailedBatchJob(db, batchQueue, job.sourceId, job.data);
    if (job.sourceName === "analyze-product") {
      const payload = productAnalysisJobSchema.safeParse(job.data);
      if (payload.success) await failProductAnalysis(db, payload.data, job.sourceId);
    }
    if (job.sourceName === "canvas-ai-edit") {
      const payload = canvasEditJobPayloadSchema.safeParse(job.data);
      if (payload.success) await failCanvasEdit(db, job.sourceId, payload.data.designId, "JobFailed");
    }
    if (job.sourceName === "export-zip") {
      const payload = exportZipJobPayloadSchema.safeParse(job.data);
      if (payload.success) {
        const { finishFailedExport } = await import("./export/zip.ts");
        await finishFailedExport(db, payload.data.exportId, environment);
      }
    }
    if (job.sourceName === "apply-template") {
      const payload = templateJobPayloadSchema.safeParse(job.data);
      if (payload.success) await failTemplateItem(db, payload.data.applicationId, job.sourceId);
    }
  });
  await Promise.all(
    workerJobNameSchema.options.map((name) =>
      boss.work(
        name,
        {
          localConcurrency: jobConcurrency[name],
          perJobResults: true,
          ...(name === "generate-variant" && { groupConcurrency: 1 }),
          ...((name === "analyze-product" || name === "apply-template") && { batchSize: 4, burstWhenBatchFull: true }),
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
