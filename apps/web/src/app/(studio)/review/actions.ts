"use server";

import { envSchema } from "@ipig/core";
import { reviewDecisionSchema } from "@ipig/db/review-input";
import { saveReviewDecision } from "@ipig/db/review-queries";
import { refresh } from "next/cache";
import { getSelectedBrandId, withDatabase } from "../../../brand/selection";
import { getAnalysisProducer } from "../products/analysis-queue";

export async function decideReview(brand: string, input: unknown) {
  const parsed = reviewDecisionSchema.safeParse(input);
  if (!parsed.success) return "invalid";
  const brandId = await getSelectedBrandId();
  if (!brandId || brandId !== brand) return "stale";
  if (parsed.data.action === "regenerate" && envSchema.shape.PROVIDER_MODE.parse(process.env.PROVIDER_MODE) !== "fake") {
    return "regenerationUnavailable";
  }
  try {
    const result = await withDatabase((db) =>
      saveReviewDecision(db, getAnalysisProducer, brandId, parsed.data),
    );
    if (result === "saved") refresh();
    return result;
  } catch (error) {
    console.error("Could not save review decision", error);
    return "saveFailed";
  }
}
