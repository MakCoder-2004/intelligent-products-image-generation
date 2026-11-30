import { describe, expect, it } from "vitest";
import { composePrompt } from "./generation/prompt.ts";
import {
  productAnalysisSchema,
  productObservationFromSaved,
  type ProductAnalysis,
} from "./product-analysis.ts";

const assembly: ProductAnalysis = {
  target: {
    description: "A ring linked to a wrist chain",
    evidence: ["In-focus links connect the ring to the wrist chain."],
    confidence: 0.99,
    ambiguous: false,
  },
  category: { suggested: "hand-chain", confidence: 0.97 },
  attributes: {
    metalColor: "Yellow gold-toned",
    stones: [{ type: null, color: "Blue", count: null }],
    style: null,
    dominantColors: ["Gold", "Blue"],
    description: "A connected hand chain with a blue accent.",
  },
  incidental: [
    { kind: "jewelry", description: "Out-of-focus stud earring" },
    { kind: "prop", description: "Linen backdrop" },
  ],
  uncertainties: ["Part of the setting is occluded."],
};

describe("product analysis", () => {
  it("keeps a coherent assembly, its evidence and hidden attributes separate from incidental objects", () => {
    const parsed = productAnalysisSchema.parse(assembly);
    expect(parsed.target).toEqual(assembly.target);
    expect(parsed.category.suggested).toBe("hand-chain");
    expect(parsed.incidental).toEqual(assembly.incidental);
    expect(parsed.attributes.stones?.[0]).toEqual({ type: null, color: "Blue", count: null });
    expect(parsed.attributes.style).toBeNull();
  });

  it("allows a clear target outside the taxonomy and independently flags an ambiguous target", () => {
    const unsupported = productAnalysisSchema.parse({
      ...assembly,
      target: { ...assembly.target, description: "A pair of drop earrings" },
      category: { suggested: "unsupported", confidence: 0.98 },
    });
    expect(unsupported.target.ambiguous).toBe(false);
    expect(unsupported.category.suggested).toBe("unsupported");
    const ambiguous = productAnalysisSchema.parse({
      ...assembly,
      target: { ...assembly.target, ambiguous: true, competingTargets: ["Separate bracelet"] },
      category: { suggested: "uncertain", confidence: 0.4 },
      attributes: { ...assembly.attributes, metalColor: null, stones: null },
    });
    expect(ambiguous.target.competingTargets).toEqual(["Separate bracelet"]);
    expect(ambiguous.attributes.stones).toBeNull();
  });

  it("requires evidence, a defined category and explicit unknown stone counts", () => {
    expect(
      productAnalysisSchema.safeParse({ ...assembly, target: { ...assembly.target, evidence: [] } })
        .success,
    ).toBe(false);
    expect(
      productAnalysisSchema.safeParse({
        ...assembly,
        category: { suggested: "Earrings / Hoops", confidence: 1 },
      }).success,
    ).toBe(false);
    expect(
      productAnalysisSchema.safeParse({
        ...assembly,
        category: {
          suggested: "earrings",
          confidence: 0.95,
          proposal: {
            nameAr: "\u0623\u0642\u0631\u0627\u0637",
            nameEn: "Earrings",
            rules: [{ shotType: "Flat lay", bodyPlacement: null, props: [] }],
          },
        },
      }).success,
    ).toBe(true);
    for (const count of [undefined, -1, 0.5]) {
      expect(
        productAnalysisSchema.safeParse({
          ...assembly,
          attributes: { ...assembly.attributes, stones: [{ type: null, color: "Blue", count }] },
        }).success,
      ).toBe(false);
    }
  });
});

it("passes edited facts, target evidence and uncertainty to the composer", () => {
  const observation = productObservationFromSaved({
    id: "one",
    sku: "SKU",
    confirmedCategory: "hand-chain",
    attributes: {
      status: "completed",
      jobId: "abda92bc-ca1c-40cc-9001-59eaa5d79698",
      filename: "hand-chain.png",
      analysis: assembly,
      editedAttributes: {
        ...assembly.attributes,
        metalColor: "Silver-toned",
        description: "A continuous silver-toned chain.",
        style: "Minimal",
        dominantColors: ["Silver"],
      },
    },
  });
  const prompt = composePrompt({
    product: observation,
    variant: {
      reference: {
        id: "reference",
        categories: ["hand-chain"],
        recipe: { shotType: "Flat lay", composition: "Centered", lighting: "Soft" },
      },
      whyPicked: "Category fit",
    },
    brand: { name: "Studio", palette: {} },
    provider: "openai",
  });
  expect(prompt).toContain("Target jewelry in image 1: A ring linked to a wrist chain");
  expect(prompt).toContain("Product observations: A continuous silver-toned chain.");
  expect(prompt).toContain("Metal color: Silver-toned");
  expect(prompt).toContain("Observed product style: Minimal");
  expect(prompt).toContain("Observed product colors: Silver");
  expect(prompt).toContain("Part of the setting is occluded.");
  expect(prompt).toContain(
    "Incidental jewelry and props to ignore in image 1: Out-of-focus stud earring, Linen backdrop",
  );
  expect(prompt).toContain("Observed stone group 1: color: Blue");
  expect(prompt).not.toContain("count: null");
});

it("uses the resolved piece and edited attributes when analysis describes a different target", () => {
  const state = {
    status: "completed" as const,
    jobId: "abda92bc-ca1c-40cc-9001-59eaa5d79698",
    filename: "two-pieces.png",
    analysis: {
      ...assembly,
      target: { ...assembly.target, competingTargets: ["Out-of-focus stud earring"] },
    },
  };
  const input = { id: "one", sku: "SKU", confirmedCategory: "brooch" };
  expect(productObservationFromSaved({ ...input, attributes: state }).targetNeedsConfirmation).toBe(
    true,
  );
  const observation = productObservationFromSaved({
    ...input,
    attributes: {
      ...state,
      resolvedTarget: "The small silver brooch beside the chain",
      editedAttributes: {
        metalColor: "Silver-toned",
        stones: [],
        style: "Minimal",
        dominantColors: ["Silver"],
        description: null,
      },
    },
  });
  expect(observation).toMatchObject({
    targetNeedsConfirmation: false,
    targetDescription: "The small silver brooch beside the chain",
    description: "The small silver brooch beside the chain",
    metalColor: "Silver-toned",
    stones: [],
    styleTags: ["Minimal"],
    dominantColors: ["Silver"],
  });
  expect(observation.evidence).toBeUndefined();
  expect(observation.incidentalObjects).toBeUndefined();
  expect(observation.uncertainties).toBeUndefined();
});
