import { createHash } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import type { MaskBounds, StoredCanvasEdit } from "@ipig/canvas/ai-edit";
import { availableFormats, resizeCanvas, switchCanvasFormat } from "@ipig/canvas/formats";
import { canvasFormatId, createBaseDocument, type CanvasSize } from "@ipig/canvas/schema";
import {
  envSchema,
  qcPromptPrefix,
  qcResultSchema,
  type ProviderId,
  type QcResult,
} from "@ipig/core";
import { getSpendEntry, type Database } from "@ipig/db";
import { completeCanvasEdit, failCanvasEdit, getCanvasEditJob } from "@ipig/db/canvas-queries";
import { latestJobSpend, releaseQcHold, spendKey } from "@ipig/db/ledger";
import { createStorage, objectKey } from "@ipig/db/storage";
import {
  BillingError,
  BudgetCapReached,
  generatedImageSchema,
  getProviderErrorKind,
  InvalidOutput,
  isRetryable,
  loadProviderSettings,
  withSpend,
  type createProviderRegistry,
  type ProviderImage,
} from "@ipig/providers";
import sharp from "sharp";

const maxAttempts = 3;

function describeMask({ x, y, width, height }: MaskBounds) {
  const horizontal = x + width / 2;
  const vertical = y + height / 2;
  const column = horizontal < 1 / 3 ? "left" : horizontal > 2 / 3 ? "right" : "center";
  const row = vertical < 1 / 3 ? "upper" : vertical > 2 / 3 ? "lower" : "middle";
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
  return `Restrict edits to the brush selection in the ${row} ${column} region. Its bounding box measured from the top-left is x=${percent(x)}, y=${percent(y)}, width=${percent(width)}, height=${percent(height)}. Keep pixels outside the selected region unchanged.`;
}

export function canvasEditPrompt(
  request: StoredCanvasEdit,
  size: CanvasSize,
  supportsMask: boolean,
) {
  return [
    "Edit the first image. Never change the product's stones, shape, geometry, setting, chain type, metal color or stone colors. Do not add jewelry, text, logos or watermarks. These constraints take priority over the requested change.",
    `Compose a ${size.width} by ${size.height} image.`,
    request.operation === "extend"
      ? "Extend the existing background into the new frame. Keep the original image centered and preserve all jewelry. Fill the space beyond the original framing with a continuous extension of the existing scene."
      : request.operation === "relight"
        ? "Relight the scene while preserving the product's materials, color and shape."
        : undefined,
    request.mask &&
      (supportsMask
        ? "Edit only the transparent part of the attached mask. Keep the rest of the image unchanged."
        : describeMask(request.mask.bounds)),
    request.instruction && `Requested change: ${request.instruction}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

const fidelityPrompt = [
  qcPromptPrefix,
  "Compare the jewelry in image 2 to the original product in image 1. Check only product fidelity: geometry, visible stone count and cut, setting, chain, metal color and stone colors. Mark hidden features uncertain and explain why.",
  "Scene, placement and scale are outside the scope of this check. Use pass with an out-of-scope reason for those fields. Describe each failure or uncertainty in reasons. Any fidelity failure makes the overall result fail.",
].join("\n\n");

function fidelityOnly(result: QcResult): QcResult {
  const { geometry, stones, setting, chain, metalColor, stoneColors } = result.fidelity;
  const checks = [geometry, stones, setting, chain, metalColor, stoneColors];
  const skipped = {
    status: "pass",
    reason: "Outside the scope of canvas product fidelity.",
  } as const;
  return {
    passed: checks.every(({ status }) => status !== "fail"),
    fidelity: {
      geometry,
      stones,
      setting,
      chain,
      metalColor,
      stoneColors,
      placement: skipped,
      scale: skipped,
    },
    scene: { artifacts: skipped, unwantedMarks: skipped, brandColors: skipped },
    reasons: [
      ...new Set(checks.flatMap(({ status, reason }) => (status === "pass" ? [] : [reason]))),
    ],
  };
}

async function retryCall<T>(run: (attempt: number) => Promise<T>, signal?: AbortSignal) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run(attempt);
    } catch (error) {
      const kind = getProviderErrorKind(error);
      if (!kind || !isRetryable(kind) || attempt === maxAttempts) throw error;
      await setTimeout(1000 * 2 ** (attempt - 1), undefined, { signal });
    }
  }
}

// The ledger decides affordability atomically. Routing never substitutes for the cap check.
async function routeCanvasEdit<T>(
  primary: ProviderId,
  fallback: ProviderId | undefined,
  run: (provider: ProviderId, offset: number) => Promise<T>,
) {
  try {
    return await run(primary, 0);
  } catch (error) {
    const kind = getProviderErrorKind(error);
    if (
      fallback &&
      fallback !== primary &&
      (kind === "QuotaExceeded" || kind === "BudgetCapReached" || kind === "BillingError")
    ) {
      try {
        return await run(fallback, maxAttempts);
      } catch (fallbackError) {
        if (getProviderErrorKind(fallbackError) !== "BillingError") throw fallbackError;
      }
    }
    throw error;
  }
}

function qcId(id: string, attempt: number) {
  const hash = createHash("sha256").update(`canvas-qc:${id}:${attempt}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

type WorkerServices = {
  db: Database;
  registry: ReturnType<typeof createProviderRegistry>;
  environment: NodeJS.ProcessEnv;
};

export async function handleCanvasEdit(
  { db, registry, environment }: WorkerServices,
  designId: string,
  { id, signal }: { id: string; signal?: AbortSignal },
) {
  const job = await getCanvasEditJob(db, designId, id);
  if (job?.status !== "queued") return { version: job?.version ?? null };

  const fake = envSchema.shape.PROVIDER_MODE.parse(environment.PROVIDER_MODE) === "fake";
  if (!fake) {
    await failCanvasEdit(db, id, designId, "BillingError");
    return { kind: "BillingError" };
  }

  const { request, document } = job;
  const size = request.size ?? document.size;
  const brand = job.sourceKey.split("/")[0];
  const storage = createStorage(brand, environment);
  const read = async (key: string) => Buffer.from((await storage.get(key)).bytes);
  const png = (bytes: Uint8Array<ArrayBuffer>): ProviderImage => ({
    bytes,
    contentType: "image/png",
  });
  const outputKey = (attempt: number) =>
    objectKey(brand, "canvas-edits", id, `result-${attempt}.png`);
  const fallback = request.provider === "openai" ? "codex" : "openai";

  try {
    // Only the photographic background goes to the image provider.
    const { renderPng } = await import("@ipig/canvas/node");
    const base = await renderPng({ ...document, layers: [], formats: [] }, read);
    const mask =
      request.mask &&
      png(
        await sharp(await read(request.mask.key))
          .resize({ ...document.size, fit: "fill", kernel: "nearest" })
          .png()
          .toBuffer(),
      );
    const previous = await latestJobSpend(db, id, 2 * maxAttempts);
    async function generate(provider: ProviderId, offset: number) {
      const settings = await loadProviderSettings(db, provider, environment);
      return retryCall(async (localAttempt) => {
        const attempt = offset + localAttempt;
        const checkId = qcId(id, attempt);
        const qcCall = {
          jobId: checkId,
          imageJobId: id,
          attempt: 1,
          provider,
          operation: "canvas-fidelity-qc",
          model: settings.visionModel,
          estimatedCostUsd: settings.estimatedVisionCostUsd,
        };
        try {
          const earlier = await getSpendEntry(db, spendKey(id, attempt));
          if (earlier?.status === "released" && earlier.outcome === null) {
            throw settings.enabled
              ? new BudgetCapReached("The previous edit reservation exceeded the budget cap")
              : new BillingError("The selected provider is disabled");
          }
          const image = await withSpend(db, {
            jobId: id,
            attempt,
            provider,
            operation: "canvas-ai-edit",
            model: settings.imageModel,
            estimatedCostUsd: settings.estimatedImageCostUsd,
            qc: qcCall,
            replayable: fake,
            signal,
            acquireSlot: () => registry.acquireSlot(settings, signal),
            execute: async (context) => {
              const adapter = registry.getAdapter({
                ...settings,
                imageModel: context.model,
                estimatedImageCostUsd: context.estimatedCostUsd,
              });
              const supportsMask = adapter.supportsMask === true;
              const generated = generatedImageSchema.safeParse(
                await adapter.generate(
                  {
                    inputImages: [png(base)],
                    size,
                    prompt: canvasEditPrompt(request, size, supportsMask),
                    edit: {
                      operation: request.operation,
                      mask:
                        supportsMask && mask
                          ? { bytes: mask.bytes, contentType: "image/png" }
                          : undefined,
                    },
                  },
                  { ...context, attempt: localAttempt },
                ),
              );
              if (!generated.success) throw new InvalidOutput("Invalid canvas edit result");
              const bytes = await sharp(generated.data.image.bytes)
                .autoOrient()
                .resize({ ...size, fit: "cover" })
                .png()
                .toBuffer()
                .catch((cause: unknown) => {
                  throw new InvalidOutput("The edit is not a decodable image", { cause });
                });
              const key = outputKey(attempt);
              context.signal?.throwIfAborted();
              await storage.put(key, bytes, "image/png");
              return {
                key,
                model: generated.data.model,
                cost: Number(context.estimatedCostUsd),
              };
            },
          });
          return {
            ...image,
            provider,
            qcCall,
            settings,
            attempts: localAttempt + Number(offset > 0),
          };
        } catch (error) {
          if (getProviderErrorKind(error)) await releaseQcHold(db, checkId);
          throw error;
        }
      }, signal);
    }
    const result =
      previous && previous.attempt > maxAttempts
        ? await generate(fallback, maxAttempts)
        : await routeCanvasEdit(request.provider, fallback, generate);

    const original = await sharp(await read(job.productKey))
      .autoOrient()
      .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
    const edited = await read(result.key);
    const { quality, qcCost } = await retryCall(
      (attempt) =>
        withSpend(db, {
          ...result.qcCall,
          attempt,
          replayable: fake,
          signal,
          acquireSlot: () => registry.acquireSlot(result.settings, signal),
          execute: async (context) => {
            const adapter = registry.getAdapter({
              ...result.settings,
              visionModel: context.model,
              estimatedVisionCostUsd: context.estimatedCostUsd,
            });
            const check = qcResultSchema.safeParse(
              await adapter.analyze(
                {
                  images: [png(original), png(edited)],
                  prompt: fidelityPrompt,
                  schema: qcResultSchema,
                },
                context,
              ),
            );
            if (!check.success) throw new InvalidOutput("Invalid canvas fidelity result");
            return { quality: fidelityOnly(check.data), qcCost: Number(context.estimatedCostUsd) };
          },
        }),
      signal,
    );

    const target = canvasFormatId(size);
    const savedFormat = availableFormats(document).find(
      (format) => canvasFormatId(format.size) === target,
    );
    const resized =
      request.operation === "extend"
        ? savedFormat
          ? switchCanvasFormat(document, savedFormat)
          : resizeCanvas(document, size, "extend", document.background)
        : document;
    const baseImage = createBaseDocument(result.key).baseImage;
    const version = await completeCanvasEdit(db, {
      id,
      designId,
      document: {
        ...resized,
        baseImage:
          request.operation === "extend" ? { ...baseImage, resizeMode: "extend" } : baseImage,
      },
      provenance: {
        provider: result.provider,
        model: result.model,
        estimatedCostUsd: result.cost + qcCost,
        attempts: result.attempts,
        qc: { status: quality.passed ? "passed" : "failed", reasons: quality.reasons },
      },
      quality,
    });
    return { version: version ?? null };
  } catch (error) {
    signal?.throwIfAborted();
    const kind = getProviderErrorKind(error);
    if (!kind) throw error;
    await failCanvasEdit(db, id, designId, kind);
    return { kind };
  } finally {
    storage.close();
  }
}
