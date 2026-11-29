import { z } from "zod";

export const rejectionReasonSchema = z.enum([
  "product_changed",
  "wrong_scale",
  "wrong_placement",
  "colors_off",
  "artifacts",
  "other",
]);

export const regenerationOptionSchema = z.enum([
  "same_reference",
  "different_reference",
  "different_provider",
]);

const requestId = z.uuid();
export const regenerationRequestSchema = z.strictObject({
  option: regenerationOptionSchema,
  requestId,
});
export type RegenerationRequest = z.infer<typeof regenerationRequestSchema>;

export const reviewStateSchema = z.enum(["pending", "approved", "rejected"]);
export const reviewQcSchema = z.enum(["passed", "flagged"]);

const target = { variantId: z.uuid(), attemptId: z.uuid(), requestId };
export const reviewDecisionSchema = z.discriminatedUnion("action", [
  z.strictObject({ ...target, action: z.literal("approve") }),
  z.strictObject({
    ...target,
    action: z.literal("reject"),
    reason: rejectionReasonSchema,
    note: z.string().trim().min(1).max(240).optional(),
  }),
  z.strictObject({
    ...target,
    action: z.literal("regenerate"),
    option: regenerationOptionSchema,
  }),
]).refine(
  (input) => input.action !== "reject" || input.reason !== "other" || !!input.note,
  { path: ["note"] },
);

export type ReviewDecision = z.infer<typeof reviewDecisionSchema>;
export type ReviewState = z.infer<typeof reviewStateSchema>;
