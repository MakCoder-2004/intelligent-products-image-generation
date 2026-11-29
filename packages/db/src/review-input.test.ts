import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { regenerationOptionSchema, rejectionReasonSchema, reviewDecisionSchema } from "./review-input.ts";

const attempt = { variantId: randomUUID(), attemptId: randomUUID() };
const target = { ...attempt, requestId: randomUUID() };

it("keeps rejection codes and requires a meaningful note for Other", () => {
  for (const reason of rejectionReasonSchema.options) {
    expect(reviewDecisionSchema.safeParse({ ...target, action: "reject", reason, note: "Explanation" }).success).toBe(true);
  }
  for (const note of [undefined, "  ", "a".repeat(241)]) {
    expect(reviewDecisionSchema.safeParse({ ...target, action: "reject", reason: "other", note }).success).toBe(false);
  }
  expect(reviewDecisionSchema.safeParse({ ...target, action: "reject", reason: "unknown" }).success).toBe(false);
  expect(reviewDecisionSchema.parse({ ...target, action: "reject", reason: "other", note: "  Explain  " }))
    .toMatchObject({ note: "Explain" });
});

it("validates all regeneration options", () => {
  for (const option of regenerationOptionSchema.options) {
    expect(reviewDecisionSchema.safeParse({ ...target, action: "regenerate", option }).success)
      .toBe(true);
  }
  expect(reviewDecisionSchema.safeParse({ ...target, action: "regenerate", option: "unknown" }).success)
    .toBe(false);
});

it.each([
  { action: "approve" },
  { action: "reject", reason: "artifacts" },
  { action: "regenerate", option: "same_reference" },
] as const)("requires a request UUID for $action", (decision) => {
  expect(reviewDecisionSchema.safeParse({ ...attempt, ...decision }).success).toBe(false);
  expect(reviewDecisionSchema.safeParse({ ...attempt, ...decision, requestId: "invalid" }).success).toBe(false);
  expect(reviewDecisionSchema.safeParse({ ...target, ...decision }).success).toBe(true);
});
