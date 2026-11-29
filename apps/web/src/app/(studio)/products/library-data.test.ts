import type { ProductAnalysis } from "@ipig/core";
import { describe, expect, it } from "vitest";
import { productReview, type ProductRow } from "./library-data";

const job = { jobId: "abda92bc-ca1c-40cc-9001-59eaa5d79698", filename: "sample.png" };
const analysis: ProductAnalysis = {
  target: {
    description: "A matching pair of earrings",
    confidence: 0.96,
    evidence: ["Both earrings are centered and equally sharp."],
    ambiguous: false,
  },
  category: { suggested: "unsupported", confidence: 0.97 },
  attributes: {
    metalColor: "Silver-toned",
    stones: null,
    style: "Drop",
    dominantColors: ["Silver"],
    description: "A pair of silver-toned drop earrings.",
  },
  incidental: [],
  uncertainties: ["The settings are partly hidden."],
};
const row: ProductRow = {
  id: "product",
  sku: "sample",
  thumbnail: "",
  categoryId: null,
  suggestedCategoryId: null,
  categoryConfidence: analysis.category.confidence,
  attributes: { ...job, status: "completed", analysis },
};

describe("product library review", () => {
  it("shows a clear unsupported analysis and allows manual assignment without bulk confirmation", () => {
    expect(productReview(row)).toMatchObject({
      status: "unsupported",
      suggestionStatus: "unsupported",
      canConfirm: false,
      canCorrect: true,
      confidence: 0.97,
      attributes: analysis.attributes,
    });
  });

  it("requires target confirmation even when the model suggests a supported category", () => {
    const review = productReview({
      ...row,
      suggestedCategoryId: "ring-category",
      attributes: {
        ...job,
        status: "completed",
        analysis: {
          ...analysis,
          target: { ...analysis.target, ambiguous: true },
          category: { ...analysis.category, suggested: "ring" },
        },
      },
    });
    expect(review).toMatchObject({
      status: "ambiguous",
      suggestionStatus: "ambiguous",
      canConfirm: false,
      canCorrect: false,
      targetNeedsConfirmation: true,
    });
  });

  it.each(["queued", "failed"] as const)(
    "shows a %s attempt without prior analysis data",
    (status) => {
      const review = productReview({ ...row, attributes: { ...job, status } });
      expect(review).toMatchObject({
        status,
        suggestionStatus: status,
        canConfirm: false,
        canCorrect: false,
        confidence: null,
        attributes: undefined,
      });
    },
  );
});
