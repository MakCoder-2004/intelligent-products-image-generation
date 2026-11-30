import {
  productAnalysisPrompt,
  productAnalysisPromptForFake,
  productAnalysisSchema,
  type ProductAnalysisJob,
} from "@ipig/core";
import { getSpendEntry, type Database } from "@ipig/db";
import { spendKey } from "@ipig/db/ledger";
import { finishProductAnalysis, getBrandProduct, listProductCategories } from "@ipig/db/product-queries";
import { createStorage } from "@ipig/db/storage";
import {
  InvalidOutput,
  providerImageSchema,
  withSpend,
  type createProviderRegistry,
  type ProviderImage,
  type ProviderSettings,
} from "@ipig/providers";

export async function analyzeProduct(
  db: Database,
  job: ProductAnalysisJob,
  call: Omit<Parameters<typeof withSpend>[1], "execute">,
  settings: ProviderSettings,
  registry: ReturnType<typeof createProviderRegistry>,
  environment: NodeJS.ProcessEnv,
) {
  const row = await getBrandProduct(db, job.brandId, job.productId);
  if (
    !row ||
    !("status" in row.attributes) ||
    row.attributes.jobId !== call.jobId ||
    row.attributes.status !== "queued"
  )
    return;
  const { filename } = row.attributes;
  const checkpoint = await getSpendEntry(db, spendKey(call.jobId, call.attempt));
  let image: ProviderImage | undefined;
  // A settled attempt replays its checkpoint even if the source is unavailable.
  if (!checkpoint || checkpoint.status === "reserved") {
    const storage = createStorage(job.brandId, environment);
    try {
      image = providerImageSchema.parse(await storage.get(row.image.key));
    } finally {
      storage.close();
    }
  }
  const result = await withSpend(db, {
    ...call,
    execute: async (context) => {
      if (!image) throw new Error("Missing product image for an unsettled analysis attempt");
      const provider = registry.getAdapter({
        ...settings,
        visionModel: context.model,
        estimatedVisionCostUsd: context.estimatedCostUsd,
      });
      const prompt =
        (environment.PROVIDER_MODE ?? "fake") === "fake"
          ? productAnalysisPromptForFake(filename)
          : `${productAnalysisPrompt}\nExisting categories: ${JSON.stringify((await listProductCategories(db)).map(({ slug, nameAr, nameEn }) => ({ slug, nameAr, nameEn })))}`;
      const output = productAnalysisSchema.safeParse(
        await provider.analyze({ images: [image], prompt, schema: productAnalysisSchema }, context),
      );
      if (!output.success)
        throw new InvalidOutput("Invalid product analysis", { cause: output.error });
      return output.data;
    },
  });
  await finishProductAnalysis(db, job, call.jobId, filename, productAnalysisSchema.parse(result));
  return { productId: job.productId };
}
