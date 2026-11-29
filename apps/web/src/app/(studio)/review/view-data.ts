import type { getReviewQueue, ReviewFilters } from "@ipig/db/review-queries";
import { reviewQcSchema, reviewStateSchema } from "@ipig/db/review-input";
import { z } from "zod";
import { parseProviderFilter } from "../batches/provider-filter";

export type ReviewSearch = Record<string, string | string[] | undefined>;
export type ReviewData = Awaited<ReturnType<typeof getReviewQueue>>;
type QueueItem = ReviewData["items"][number];
export type ReviewItem = Omit<QueueItem, "source" | "reference" | "output"> & {
  sourceThumb: string;
  resultThumb: string;
  resultUrl: string;
  sourceUrl: string;
  referenceUrl: string;
  canvasHref: string;
};

export function parseReviewFilters(search: ReviewSearch): ReviewFilters {
  const provider = parseProviderFilter(search.provider);
  return {
    batch: z.uuid().safeParse(search.batch).data,
    category: z.uuid().safeParse(search.category).data,
    provider: provider === "all" ? undefined : provider,
    qc: reviewQcSchema.safeParse(search.qc).data,
    decision: search.decision === "all" ? "all" : reviewStateSchema.safeParse(search.decision).data ?? "pending",
  };
}

export function refusalKind(reason: string) {
  if (/budget_cap|cost_over_cap|BudgetCapReached/.test(reason)) return "budget";
  if (/QuotaExceeded|BillingError/.test(reason)) return "quota";
  return "unavailable";
}
