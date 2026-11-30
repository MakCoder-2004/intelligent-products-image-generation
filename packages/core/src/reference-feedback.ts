import { z } from "zod";

export const MIN_REVIEWED_RESULTS = 5;
export const HIGH_REJECTION_RATE = 0.4;

export const referenceFeedbackSchema = z.object({
  reviewed: z.int().nonnegative(),
  rejected: z.int().nonnegative(),
  topReasons: z.array(z.object({ reason: z.string(), count: z.int().positive() })).max(3),
});
export type ReferenceFeedback = z.infer<typeof referenceFeedbackSchema>;

export function isHighRejection({ reviewed, rejected }: ReferenceFeedback) {
  return reviewed >= MIN_REVIEWED_RESULTS && rejected / reviewed >= HIGH_REJECTION_RATE;
}

export function summarizeReferenceFeedback(
  rows: Iterable<{ action: "approve" | "reject"; reason: string | null; count: number }>,
): ReferenceFeedback {
  let reviewed = 0;
  let rejected = 0;
  const reasons = new Map<string, number>();
  for (const { action, reason, count } of rows) {
    reviewed += count;
    if (action === "reject") {
      rejected += count;
      if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + count);
    }
  }
  const topReasons = [...reasons]
    .sort(([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b))
    .slice(0, 3)
    .map(([reason, count]) => ({ reason, count }));
  return { reviewed, rejected, topReasons };
}
