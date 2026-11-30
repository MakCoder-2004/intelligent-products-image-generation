"use server";

import {
  batchControlSchema,
  batchSettingsSchema,
  controlBatch,
  startPlannedBatch,
} from "@ipig/db/batch-queries";
import { createOwnerBatchQueues } from "@ipig/db/jobs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../../../brand/selection";
import { getAnalysisProducer as getJobProducer } from "../products/analysis-queue";
import { batchGenerationMode, getBatchProviderOptions } from "./providers";

export type BatchFormState = {
  errors?: string[];
  error?: "ineligible" | "noMatches" | "providersUnavailable" | "startFailed";
};

const controlInput = z.object({ id: z.uuid(), control: batchControlSchema });

export async function updateBatchStatus(id: string, control: unknown) {
  const parsed = controlInput.safeParse({ id, control });
  if (!parsed.success || (parsed.data.control === "resume" && batchGenerationMode() !== "fake")) {
    return { error: "controlUnavailable" as const };
  }
  const brandId = await getSelectedBrandId();
  if (!brandId) return { error: "controlUnavailable" as const };
  try {
    const updated = await withDatabase((db) =>
      controlBatch(db, getJobProducer, brandId, parsed.data.id, parsed.data.control),
    );
    revalidatePath(`/batches/${id}`);
    revalidatePath("/batches");
    return updated ? {} : { error: "controlUnavailable" as const };
  } catch (error) {
    console.error("Could not update batch status", error);
    return { error: "controlFailed" as const };
  }
}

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
  const mode = batchGenerationMode();
  const settings = result.data;
  if (mode === "unavailable" || (mode === "ownerPresent" && (
    settings.primaryProvider !== "codex" || settings.visionProvider !== "codex" || settings.fallbackProvider
  ))) {
    return { error: "providersUnavailable" };
  }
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
      if (mode === "fake") {
        return startPlannedBatch(db, await getJobProducer(), brandId, batchId, settings);
      }
      return db.transaction(async (tx) => {
        const prepared = await startPlannedBatch(tx, null, brandId, batchId, settings);
        if (prepared.id) await createOwnerBatchQueues(await getJobProducer(), prepared.id);
        return prepared;
      });
    });
  } catch (error) {
    console.error("Could not start batch", error);
    return { error: "startFailed" };
  }
  if (started.error) return { error: started.error };
  redirect(`/batches/${started.id}`);
}
