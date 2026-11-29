"use server";

import { envSchema } from "@ipig/core";
import { batchSettingsSchema, startPlannedBatch } from "@ipig/db/batch-queries";
import { redirect } from "next/navigation";
import { getSelectedBrandId, withDatabase } from "../../../brand/selection";
import { getAnalysisProducer as getJobProducer } from "../products/analysis-queue";
import { getBatchProviderOptions } from "./providers";

export type BatchFormState = {
  errors?: string[];
  error?: "ineligible" | "noMatches" | "providersUnavailable" | "startFailed";
};

export async function startBatch(
  brandId: string,
  batchId: string,
  _state: BatchFormState,
  form: FormData,
): Promise<BatchFormState> {
  const result = batchSettingsSchema.safeParse({
    name: form.get("name"),
    productIds: form.getAll("productIds"),
    variantsPerProduct: form.get("variantsPerProduct"),
    primaryProvider: form.get("primaryProvider"),
    fallbackProvider: form.get("fallbackProvider") || null,
    visionProvider: form.get("visionProvider"),
  });
  if (!result.success) {
    return { errors: [...new Set(result.error.issues.map(({ path }) => String(path[0])))] };
  }
  if (brandId !== (await getSelectedBrandId())) return { error: "ineligible" };
  if (envSchema.shape.PROVIDER_MODE.parse(process.env.PROVIDER_MODE) !== "fake") {
    return { error: "providersUnavailable" };
  }
  const settings = result.data;
  let started;
  try {
    started = await withDatabase(async (db) => {
      const options = await getBatchProviderOptions(db);
      if (
        [settings.primaryProvider, settings.fallbackProvider, settings.visionProvider].some(
          (id) => id && !options[id].enabled,
        )
      ) {
        return { error: "providersUnavailable" as const };
      }
      return startPlannedBatch(db, await getJobProducer(), brandId, batchId, settings);
    });
  } catch (error) {
    console.error("Could not start batch", error);
    return { error: "startFailed" };
  }
  if (started.error) return { error: started.error };
  redirect(`/batches/${started.id}`);
}
