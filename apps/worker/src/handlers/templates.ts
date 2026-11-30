import { fillTemplate } from "@ipig/canvas/templates";
import { canvasFormatId } from "@ipig/canvas/schema";
import { type ProviderId } from "@ipig/core";
import { schema, type Database } from "@ipig/db";
import { jobRetryLimit } from "@ipig/db/jobs";
import { batchAllowsSpend, latestJobSpend } from "@ipig/db/ledger";
import { createStorage, objectKey } from "@ipig/db/storage";
import { completeTemplateItem, failTemplateItem, getTemplateWork } from "@ipig/db/template-queries";
import {
  createProviderRegistry,
  BatchSpendBlocked,
  InvalidOutput,
  isRetryable,
  loadProviderSettings,
  locateProduct,
  productBoxSchema,
  providerImageSchema,
  spendFailureSchema,
  withSpend,
} from "@ipig/providers";
import { eq, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { assertBatchProvidersAuthorized } from "./batches.ts";
import { flattenDesign } from "./flatten-design.ts";

type Services = {
  db: Database;
  registry: ReturnType<typeof createProviderRegistry>;
  environment: NodeJS.ProcessEnv;
};
type Work = NonNullable<Awaited<ReturnType<typeof getTemplateWork>>>;
type Job = { id: string; signal?: AbortSignal };

function locationSpendId(attemptId: string) {
  // A location keeps its ledger identity across applications and remains distinct from QC.
  const hash = createHash("sha256").update(`locate-product:${attemptId}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

async function findProduct(
  { db, registry, environment }: Services,
  target: Work,
  attemptId: string,
  provider: ProviderId,
  job: Job,
  storage: ReturnType<typeof createStorage>,
) {
  const { productLocations } = schema;
  // Serialize calls for one image across applications. The worker DB is backed by a pool,
  // so the ledger can commit its checkpoints independently of this lock.
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`product-location:${attemptId}`}, 0))`,
    );
    const [cached] = await tx
      .select()
      .from(productLocations)
      .where(eq(productLocations.attemptId, attemptId));
    if (cached) return productBoxSchema.parse(cached.box);
    assertBatchProvidersAuthorized(environment);
    const spendJobId = locationSpendId(attemptId);
    const limit = jobRetryLimit + 1;
    const previous = await latestJobSpend(db, spendJobId, limit);
    const failure = spendFailureSchema.safeParse(previous?.outcome);
    const attempt = previous
      ? previous.attempt +
        Number(failure.success && isRetryable(failure.data.kind) && previous.attempt < limit)
      : 1;
    const settings = await loadProviderSettings(db, provider, environment);
    const box = await withSpend(db, {
      jobId: spendJobId,
      imageJobId: job.id,
      attempt,
      attemptId,
      provider,
      batchId: target.batchId ?? undefined,
      operation: "locate-product",
      model: settings.visionModel,
      estimatedCostUsd: settings.estimatedVisionCostUsd,
      replayable: true,
      signal: job.signal,
      acquireSlot: () => registry.acquireSlot(settings, job.signal),
      prepare: async () => {
        const image = providerImageSchema.parse(await storage.get(target.item.sourceKey));
        return (context) =>
          locateProduct(
            registry.getAdapter({
              ...settings,
              visionModel: context.model,
              estimatedVisionCostUsd: context.estimatedCostUsd,
            }),
            image,
            context,
          );
      },
    });
    await tx.insert(productLocations).values({ attemptId, box: productBoxSchema.parse(box) });
    return box;
  });
}

export async function handleTemplate(services: Services, applicationId: string, job: Job) {
  const { db, environment } = services;
  const target = await getTemplateWork(db, applicationId, job.id);
  if (!target) return;
  if (target.batchStatus && !batchAllowsSpend(target.batchStatus)) {
    await failTemplateItem(db, applicationId, job.id);
    return;
  }
  const { item, output, provider, brandId, product, document: template, scope } = target;
  const storage = createStorage(brandId, environment);
  try {
    if (
      (item.attemptId || scope.type !== "single") &&
      (!item.attemptId || !provider || output?.key !== item.sourceKey)
    ) {
      throw new InvalidOutput("The template target no longer has a generated image");
    }
    const image =
      item.attemptId && provider && output
        ? {
            size: { width: output.width, height: output.height },
            box: await findProduct(services, target, item.attemptId, provider, job, storage),
          }
        : undefined;
    const filled = fillTemplate(template, item.sourceKey, product ?? {});
    const document = image
      ? await (await import("@ipig/canvas/node")).positionTemplateForRender(filled, image, async (key) =>
          Buffer.from((await storage.get(key)).bytes),
        )
      : filled;
    let thumbnailKey: string | undefined;
    if (scope.type !== "single") {
      const png = await flattenDesign(
        brandId,
        document,
        canvasFormatId(document.size),
        "png",
        environment,
      );
      if (!png) throw new Error("Template format is missing");
      const preview = await sharp(png)
        .resize({ width: 240, height: 240, fit: "inside" })
        .webp()
        .toBuffer();
      thumbnailKey = objectKey(brandId, "template-applications", item.id, "preview.webp");
      await storage.put(thumbnailKey, preview, "image/webp");
    }
    job.signal?.throwIfAborted();
    return completeTemplateItem(db, { applicationId, itemId: job.id, document, thumbnailKey });
  } catch (error) {
    if (!(error instanceof BatchSpendBlocked)) throw error;
    await failTemplateItem(db, applicationId, job.id);
  } finally {
    storage.close();
  }
}
