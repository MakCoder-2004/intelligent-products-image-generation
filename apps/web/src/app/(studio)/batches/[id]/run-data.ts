import { hasQcMismatch, type QcResult } from "@ipig/core";
import type { getBatchDetails, getBatchQcErrors, getBatchSpend } from "@ipig/db/batch-queries";

type BatchDetails = NonNullable<Awaited<ReturnType<typeof getBatchDetails>>>;
export type BatchRun = BatchDetails & {
  spend: Awaited<ReturnType<typeof getBatchSpend>>;
  qcErrors: Awaited<ReturnType<typeof getBatchQcErrors>>;
};
export type RunVariant = BatchDetails["variants"][number];

export function failedQcLabel(result?: QcResult) {
  if (!result || Object.values(result.fidelity).some(({ status }) => status === "fail")) {
    return "failed";
  }
  return hasQcMismatch(result) ? "sceneMismatch" : "needsReview";
}

export function isBatchActive(status: BatchDetails["batch"]["status"]) {
  return status === "queued" || status === "running";
}

export function isBatchLive({ batch, variants }: BatchDetails) {
  return isBatchActive(batch.status) || variants.some(({ status }) => status === "running");
}

export function getSelectedOutput(variant: RunVariant) {
  return variant.history.find(
    ({ attempt }) => attempt.id === variant.selectedAttemptId && attempt.output,
  );
}

export function summarizeRun(variants: RunVariant[]) {
  const counts = { openai: 0, codex: 0 };
  let settled = 0;
  let passed = 0;
  let firstTry = 0;
  let regenerated = 0;
  let failed = 0;
  let flagged = 0;
  for (const variant of variants) {
    if (variant.history.some(({ attempt }) => attempt.kind === "regeneration")) regenerated++;
    if (variant.status === "queued" || variant.status === "running") continue;
    settled++;
    const selected = getSelectedOutput(variant);
    if (selected) counts[selected.attempt.provider]++;
    if (selected?.qc?.status === "passed") {
      passed++;
      if (variant.history.length === 1) firstTry++;
    }
    if (variant.status === "failed") failed++;
    if (variant.status === "review" && selected?.qc?.status === "failed") flagged++;
  }
  return { counts, settled, passed, firstTry, regenerated, failed, flagged };
}

export function getVariantState(variant: RunVariant) {
  const selected = getSelectedOutput(variant);
  switch (variant.status) {
    case "running":
      return selected && !selected.qc ? "qc" : "generating";
    case "completed":
    case "review":
      return selected?.qc?.status === "failed" ? "flagged" : "ready";
    default:
      return variant.status;
  }
}
