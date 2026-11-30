import { composeReferenceRecipePrompt, referenceRecipeSchema } from "@ipig/core";
import type { Database } from "@ipig/db";
import { referenceJobPayloadSchema } from "@ipig/db/jobs";
import type { SpendCall } from "@ipig/db/ledger";
import {
  completeReferenceExtraction,
  failReferenceExtraction,
  listReferenceShotRules,
  startReferenceExtraction,
} from "@ipig/db/reference-queries";
import { createStorage } from "@ipig/db/storage";
import {
  InvalidOutput,
  providerImageSchema,
  withSpend,
  type createProviderRegistry,
  type ProviderSettings,
} from "@ipig/providers";
import type { z } from "zod";

export async function extractReferenceRecipe(
  db: Database,
  registry: ReturnType<typeof createProviderRegistry>,
  settings: ProviderSettings,
  call: SpendCall & { signal?: AbortSignal; acquireSlot: () => Promise<() => void> },
  payload: z.infer<typeof referenceJobPayloadSchema>,
) {
  const { brandId, referenceId } = payload;
  const reference = await startReferenceExtraction(db, brandId, referenceId, call.jobId);
  if (!reference) return;

  const storage = createStorage(brandId);
  try {
    const rules = await listReferenceShotRules(db);
    const prompt = composeReferenceRecipePrompt(rules);
    const allowedCategories = new Set(rules.map(({ category }) => category));
    const object = await storage.get(reference.image.key);
    const image = providerImageSchema.parse({
      bytes: object.bytes,
      contentType: reference.image.contentType,
    });
    const result = await withSpend(db, {
      ...call,
      execute: async (context) => {
        const adapter = registry.getAdapter({
          ...settings,
          visionModel: context.model,
          estimatedVisionCostUsd: context.estimatedCostUsd,
        });
        const raw = await adapter.analyze(
          { images: [image], prompt, schema: referenceRecipeSchema },
          context,
        );
        const parsed = referenceRecipeSchema.safeParse(raw);
        if (!parsed.success) throw new InvalidOutput("Vision returned an invalid reference recipe");
        return {
          recipe: parsed.data,
          model: context.model,
          estimatedCostUsd: context.estimatedCostUsd,
        };
      },
    });
    const { suitableCategories, pose, bodyPlacement, surface, ...recipe } = result.recipe;
    await completeReferenceExtraction(db, brandId, referenceId, call.jobId, {
      recipe: {
        ...recipe,
        pose: pose ?? undefined,
        bodyPlacement: bodyPlacement ?? undefined,
        surface: surface ?? undefined,
      },
      // Category suggestions are optional. Keep the recipe even if the model invents a tag.
      categories: [...new Set(suitableCategories.filter((slug) => allowedCategories.has(slug)))],
      provider: payload.provider,
      model: result.model,
      estimatedCostUsd: result.estimatedCostUsd,
    });
  } finally {
    storage.close();
  }
}

export async function finishFailedReferenceJob(db: Database, jobId: string, raw: unknown) {
  if (referenceJobPayloadSchema.safeParse(raw).success) await failReferenceExtraction(db, jobId);
}
