"use server";

import { providerIdSchema, referenceRecolorSlotSchema, styleRecipeSchema } from "@ipig/core";
import {
  archiveReference,
  listReferenceCategories,
  requeueReferenceExtraction,
  saveReferenceRecipe,
} from "@ipig/db/reference-queries";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../../../brand/selection";
import { withReferenceQueue } from "./server";

const idSchema = z.uuid();
const editSchema = z.object({
  recipe: styleRecipeSchema.extend({
    recolorSlots: z.array(referenceRecolorSlotSchema).optional(),
  }),
  categories: z.array(z.string().min(1)).max(8),
});

export async function saveRecipeAction(id: string, input: unknown) {
  const parsed = editSchema.safeParse(input);
  if (!idSchema.safeParse(id).success) return "invalidRecipe";
  if (!parsed.success) {
    const fieldErrors = { categories: false, evidence: [] as number[] };
    let otherErrors = false;
    for (const { path } of parsed.error.issues) {
      const [section, field, index, slotField] = path;
      if (section === "categories") fieldErrors.categories = true;
      else if (field === "recolorSlots" && typeof index === "number" && slotField === "evidence")
        fieldErrors.evidence.push(index);
      else otherErrors = true;
    }
    return { fieldErrors, otherErrors };
  }
  const brandId = await getSelectedBrandId();
  if (!brandId) return "saveFailed";
  try {
    const { recipe, categories } = parsed.data;
    const result = await withDatabase(async (db) => {
      const allowed = new Set((await listReferenceCategories(db)).map(({ slug }) => slug));
      if (categories.some((slug) => !allowed.has(slug))) {
        return { fieldErrors: { categories: true, evidence: [] }, otherErrors: false };
      }
      return (await saveReferenceRecipe(db, brandId, id, recipe, categories))
        ? "saved"
        : "saveFailed";
    });
    if (result !== "saved") return result;
    revalidatePath("/references");
    return "saved";
  } catch (error) {
    console.error("Could not save reference recipe", error);
    return "saveFailed";
  }
}

export async function queueRecipeAction(id: string, input: unknown) {
  const parsed = providerIdSchema.safeParse(input);
  if (!idSchema.safeParse(id).success || !parsed.success) return false;
  const brandId = await getSelectedBrandId();
  if (!brandId) return false;
  try {
    const queued = await withReferenceQueue((boss) =>
      withDatabase((db) => requeueReferenceExtraction(db, boss, brandId, id, parsed.data)),
    );
    if (queued) revalidatePath("/references");
    return queued;
  } catch (error) {
    console.error("Could not queue reference extraction", error);
    return false;
  }
}

export async function archiveReferenceAction(id: string) {
  if (!idSchema.safeParse(id).success) return false;
  const brandId = await getSelectedBrandId();
  if (!brandId) return false;
  try {
    const archived = await withDatabase((db) => archiveReference(db, brandId, id));
    if (archived) revalidatePath("/references");
    return archived;
  } catch (error) {
    console.error("Could not archive reference", error);
    return false;
  }
}
