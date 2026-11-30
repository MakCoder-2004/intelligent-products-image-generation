import { expect, it } from "vitest";
import { isHighRejection, summarizeReferenceFeedback } from "./reference-feedback.ts";

it("combines current decision counts and ranks the most frequent tagged reasons", () => {
  const result = summarizeReferenceFeedback([
    { action: "approve", reason: null, count: 3 },
    { action: "reject", reason: "wrong_scale", count: 1 },
    { action: "reject", reason: "colors_off", count: 1 },
    { action: "reject", reason: "wrong_scale", count: 2 },
    { action: "reject", reason: null, count: 1 },
  ]);
  expect(result).toEqual({
    reviewed: 8,
    rejected: 5,
    topReasons: [{ reason: "wrong_scale", count: 3 }, { reason: "colors_off", count: 1 }],
  });
});

it.each([[4, 4, false], [5, 2, true], [5, 1, false], [8, 3, false], [8, 4, true]])(
  "flags %i reviewed and %i rejected as %s",
  (reviewed, rejected, flagged) => {
    expect(isHighRejection({ reviewed, rejected, topReasons: [] })).toBe(flagged);
  },
);
