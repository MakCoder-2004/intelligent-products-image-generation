import type { getBatchDetails, getBatchQcErrors, getBatchSpend } from "@ipig/db/batch-queries";

type BatchDetails = NonNullable<Awaited<ReturnType<typeof getBatchDetails>>>;
export type BatchRun = BatchDetails & {
  spend: Awaited<ReturnType<typeof getBatchSpend>>;
  qcErrors: Awaited<ReturnType<typeof getBatchQcErrors>>;
};
export type RunVariant = BatchDetails["variants"][number];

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
