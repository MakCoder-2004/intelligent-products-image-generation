import { csvRow, qcResultSchema } from "@ipig/core";
import type { ExportItem } from "@ipig/db/export-queries";
import { z } from "zod";

type MetadataItem = Omit<ExportItem, "output" | "variantId" | "attemptId" | "decisionId">;
const terminalQcFailure = z.object({ errorCode: z.string().min(1), errorMessage: z.string().optional() });

function qcReasons(details: MetadataItem["qcDetails"]) {
  const result = qcResultSchema.safeParse(details);
  if (result.success) return result.data.reasons;
  const failure = terminalQcFailure.safeParse(details);
  if (!failure.success) return [];
  const { errorCode, errorMessage } = failure.data;
  return errorMessage ? [errorCode, errorMessage] : [errorCode];
}

export const metadataHeader = "\uFEFF" + csvRow([
  "filename", "SKU", "category_ar", "category_en", "batch", "reference", "provider",
  "model", "estimated_cost_usd", "attempts", "qc_status", "qc_reasons", "approved_at",
]);

export function metadataRow(filename: string, item: MetadataItem) {
  return csvRow([
    filename, item.sku, item.categoryAr, item.categoryEn, item.batch ?? item.batchId,
    item.reference ?? item.referenceId, item.provider === "openai" ? "Credits" : "Codex",
    item.model, item.estimatedCost, item.attempts, item.qcStatus,
    qcReasons(item.qcDetails).join("; "), item.approvedAt.toISOString(),
  ]);
}
