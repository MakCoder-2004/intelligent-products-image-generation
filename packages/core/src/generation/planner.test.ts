import { describe, expect, it } from "vitest";
import { distributeBatchReferences, planVariants, renderVariantReasons } from "../index.ts";
import type { PlannerInput, Reference, StyleRecipe, VariantReason } from "../index.ts";
import { handChainPlacementSceneTag } from "./reference-recipe.ts";

function reference(id: string, shotType: string, recipe: Partial<StyleRecipe> = {}): Reference {
  return {
    id,
    categories: ["ring"],
    recipe: { shotType, composition: "Centered", lighting: "Soft sidelight", ...recipe },
  };
}

const input: PlannerInput = {
  product: {
    id: "product",
    description: "An open band",
    confirmedCategory: "Ring",
    compatibilityTags: ["open band"],
  },
  brand: { name: "Studio", palette: {}, avoidedTags: ["glitter"] },
  categoryRule: {
    category: "ring",
    shots: [
      { shotType: "macro" },
      { shotType: "worn", allowedBodyPlacements: ["finger"] },
      { shotType: "plinth" },
    ],
  },
  references: [
    { ...reference("wrong-category", "macro"), categories: ["brooch"] },
    reference("forbidden-shot", "held"),
    reference("wrong-placement", "worn", { bodyPlacement: "wrist" }),
    reference("required-tag-missing", "macro", { requiredProductTags: ["closed band"] }),
    reference("excluded-product", "macro", { excludedProductTags: ["OPEN BAND"] }),
    reference("brand-conflict", "macro", { sceneTags: ["glitter"] }),
    reference("macro-1", "MACRO", { requiredProductTags: ["open band"] }),
    reference("macro-1", "MACRO"),
    reference("macro-2", "macro"),
    reference("macro-3", "macro"),
    reference("macro-4", "macro"),
    reference("worn", "worn", { bodyPlacement: "finger" }),
    reference("plinth", "plinth", { props: ["ceramic stand"] }),
  ],
};

describe("distributeBatchReferences", () => {
  const choice = (id: string, shotType = "macro", reasons: VariantReason[] = []) =>
    ({ id, shotType, reasons });

  it("shares the top-ranked pool without reusing a reference when another product can take it", () => {
    const shared = choice("shared");
    const available = choice("available", "worn", [
      { code: "shot_diversity", values: { shotType: "worn" } },
    ]);
    const products = [[shared, available], [shared], []];

    expect(distributeBatchReferences(products, 1)).toEqual([[{ ...available, reasons: [] }], [shared], []]);
    expect(distributeBatchReferences(products, 2)).toEqual([
      [{ ...available, reasons: [] }, {
        ...shared, reasons: [{ code: "shot_diversity", values: { shotType: "macro" } }],
      }],
      [shared],
      [],
    ]);
  });

  it("spreads common references in rounds while keeping a different reference per variant", () => {
    const shortlist = [choice("first"), choice("second", "worn"), choice("third"), choice("fourth", "worn")];
    const allocation = distributeBatchReferences([shortlist, shortlist], 2);
    expect(allocation.map((references) => references.map(({ id }) => id))).toEqual([
      ["first", "fourth"], ["second", "third"],
    ]);
  });
});

describe("planVariants", () => {
  it("down-ranks high-rejection references within the compatible set", () => {
    const preferred = reference("a-preferred", "macro", { styleTags: ["minimal"] });
    const alternative = reference("b-alternative", "macro");
    const incompatible = { ...reference("a-incompatible", "macro"), categories: ["brooch"] };
    const request = {
      ...input, product: { ...input.product, styleTags: ["minimal"] },
      references: [incompatible, preferred, alternative], variantCount: 2,
    };
    const ids = (plan: ReturnType<typeof planVariants>) => plan.variants.map(({ reference }) => reference.id);
    expect(ids(planVariants(request))).toEqual(["a-preferred", "b-alternative"]);
    expect(ids(planVariants({
      ...request, references: [
        incompatible, { ...preferred, reviewFeedback: { reviewed: 5, rejected: 2, topReasons: [] } }, alternative,
      ],
    }))).toEqual(["b-alternative", "a-preferred"]);
  });

  it.each([
    { variantCount: undefined, count: 4 },
    { variantCount: 1, count: 1 },
    { variantCount: 6, count: 6 },
  ])(
    "selects $count distinct compatible references from the entire library",
    ({ variantCount, count }) => {
      const request = { ...input, variantCount };
      const plan = planVariants(request);
      const ids = plan.variants.map(({ reference }) => reference.id);
      const shots = plan.variants.map(({ reference }) => reference.recipe.shotType.toLowerCase());
      expect(ids).toHaveLength(count);
      expect(new Set(ids).size).toBe(count);
      expect(ids.every((id) => /^(macro-[1-4]|worn|plinth)$/.test(id))).toBe(true);
      expect(new Set(shots.slice(0, Math.min(count, 3))).size).toBe(Math.min(count, 3));
      expect(plan.variants[0]?.whyPicked).toContain("confirmed category Ring");
      expect(plan.variants[0]?.reasons).toEqual([
        { code: "category_match", values: { category: "Ring", shotType: "MACRO" } },
        { code: "product_features", values: { tags: ["open band"] } },
      ]);
      if (count > 1) {
        expect(plan.variants[1]?.reasons).toContainEqual({
          code: "shot_diversity",
          values: { shotType: "plinth" },
        });
      }
      expect(plan.warning).toBeUndefined();
      expect(planVariants(structuredClone(request))).toEqual(plan);
    },
  );

  it("checks placements per shot and ranks preferred props without excluding other props", () => {
    const plan = planVariants({
      ...input,
      categoryRule: {
        category: "ring",
        shots: [
          { shotType: "worn", allowedBodyPlacements: ["finger"], preferredProps: ["linen"] },
          {
            shotType: "held",
            allowedBodyPlacements: ["between fingers"],
            preferredProps: ["silk"],
          },
          { shotType: "macro" },
        ],
      },
      references: [
        reference("a-other-prop", "worn", { bodyPlacement: "finger", props: ["silk"] }),
        reference("b-preferred-prop", "worn", {
          bodyPlacement: "FINGER",
          props: ["velvet"],
          recolorSlots: [{ kind: "prop", surface: "Linen", paletteSlot: "accent" }],
        }),
        reference("wrong-shot", "worn", { bodyPlacement: "between fingers", props: ["linen"] }),
        reference("wrong-macro", "macro", { bodyPlacement: "finger" }),
        reference("held", "held", { bodyPlacement: "between fingers", props: ["silk"] }),
      ],
      variantCount: 4,
    });
    expect(plan.variants.map(({ reference }) => reference.id)).toEqual([
      "b-preferred-prop",
      "held",
      "a-other-prop",
    ]);
    expect(plan.variants[0]?.reasons).toContainEqual({
      code: "category_prop_preference",
      values: { tags: ["linen"] },
    });
    expect(plan.warning).toEqual({ code: "insufficient_matches", requested: 4, available: 3 });
  });

  it("matches combined placements only when each is allowed for the shot", () => {
    const plan = planVariants({
      ...input,
      product: { ...input.product, confirmedCategory: "necklace" },
      categoryRule: {
        category: "necklace",
        shots: [{ shotType: "On neck / collarbone", allowedBodyPlacements: ["neck", "collarbone"] }],
      },
      references: ["Neck and collarbone", "neck / wrist"].map((bodyPlacement) => ({
        ...reference(bodyPlacement, "On neck / collarbone", { bodyPlacement }),
        categories: ["necklace"],
      })),
    });

    expect(plan.variants.map(({ reference }) => reference.id)).toEqual(["Neck and collarbone"]);
  });

  it.each([
    {
      category: "anklet",
      shotType: "Draped on prop",
      matches: ["curved-stand", "wooden-block"],
    },
    {
      category: "chain-bracelet",
      shotType: "Draped over curved prop",
      matches: ["curved-stand"],
    },
  ])("adapts a tagged prop reference to the approved $category shot", ({ category, shotType, matches }) => {
    const onProp = (id: string, recipe?: Partial<StyleRecipe>) => ({
      ...reference(id, "Hung on prop or bust", recipe),
      categories: ["necklace", "anklet", "chain-bracelet"],
    });
    const curved = onProp("curved-stand", { props: ["Curved wooden display"] });
    const refs = [
      curved,
      onProp("wooden-block", { props: ["Rectangular wooden block"] }),
      { ...curved, id: "untagged", categories: [] },
      onProp("worn", { bodyPlacement: "wrist", props: curved.recipe.props }),
    ];
    const request = {
      ...input,
      product: { ...input.product, confirmedCategory: category },
      categoryRule: { category, shots: [{ shotType }] },
      references: refs,
    };
    const plan = planVariants(request);

    expect(plan.variants.map(({ reference }) => reference.id)).toEqual(matches);
    expect(plan.variants[0]?.reference.recipe.shotType).toBe(shotType);
    expect(plan.variants[0]?.reasons[0]).toEqual({
      code: "category_match",
      values: { category, shotType },
    });
    expect(curved.recipe.shotType).toBe("Hung on prop or bust");
    expect(planVariants({ ...request, allowedShotTypes: ["Flat lay"] }).variants).toEqual([]);
    const genericShot = "Draped on prop";
    const restricted = planVariants({
      ...request,
      categoryRule: { category, shots: [{ shotType: "Draped over curved prop" }, { shotType: genericShot }] },
      allowedShotTypes: [genericShot],
    });
    expect(restricted.variants.map(({ reference }) => reference.recipe.shotType)).toEqual([
      genericShot,
      genericShot,
    ]);
  });

  it("adapts only tagged wrist or finger shots with a visible hand-chain placement", () => {
    const visible = (id: string, shotType: string, bodyPlacement: string) => ({
      ...reference(id, shotType, { bodyPlacement, sceneTags: [handChainPlacementSceneTag] }),
      categories: ["hand-chain", "ring"],
    });
    const wrist = visible("wrist", "On wrist", "wrist");
    const finger = visible("finger", "On finger", "finger");
    const flat = { ...reference("flat", "Flat lay"), categories: ["hand-chain"] };
    const request: PlannerInput = {
      ...input,
      product: { ...input.product, confirmedCategory: "hand-chain" },
      categoryRule: {
        category: "hand-chain",
        shots: [
          { shotType: "Worn on back of hand", allowedBodyPlacements: ["back of hand"] },
          { shotType: "Flat lay" },
        ],
      },
      references: [
        wrist, finger, flat,
        { ...wrist, id: "obscured", recipe: { ...wrist.recipe, sceneTags: [] } },
        visible("wrong-placement", "On wrist", "ankle"),
        visible("not-worn", "Held in hand", "wrist"),
        { ...finger, id: "ring-only", categories: ["ring"] },
      ],
    };

    const plan = planVariants(request);
    expect(plan.variants.map(({ reference }) => reference.id)).toEqual(["finger", "flat", "wrist"]);
    expect(plan.variants[0]?.reference.recipe).toMatchObject({
      shotType: "Worn on back of hand",
      bodyPlacement: "back of hand",
      pose: expect.stringContaining("original connections"),
    });
    expect(plan.variants[0]?.reasons[0]).toMatchObject({ values: { shotType: "Worn on back of hand" } });
    expect(finger.recipe).toMatchObject({ shotType: "On finger", bodyPlacement: "finger" });
    expect(planVariants({ ...request, allowedShotTypes: ["Flat lay"] }).variants.map(
      ({ reference }) => reference.id,
    )).toEqual(["flat"]);
    expect(planVariants({
      ...request, categoryRule: { category: "hand-chain", shots: [{ shotType: "Flat lay" }] },
    }).variants.map(({ reference }) => reference.id)).toEqual(["flat"]);
  });

  it("requires a placement for shots with allowed placements", () => {
    const plan = planVariants({
      ...input,
      references: [
        reference("missing-placement", "worn"),
        reference("matching-placement", "worn", { bodyPlacement: "finger" }),
        reference("macro-without-placement", "macro"),
      ],
      variantCount: 3,
    });
    expect(plan.variants.map(({ reference }) => reference.id)).toEqual([
      "macro-without-placement",
      "matching-placement",
    ]);
    expect(plan.warning).toEqual({ code: "insufficient_matches", requested: 3, available: 2 });
  });

  it.each([
    { allowedShotTypes: ["worn"], available: 1 },
    { allowedShotTypes: ["held"], available: 0 },
    { allowedShotTypes: [], available: 0 },
    { allowedShotTypes: ["macro"], available: 4 },
  ])(
    "warns when the selected shot types yield $available matches",
    ({ allowedShotTypes, available }) => {
      const plan = planVariants({ ...input, allowedShotTypes, variantCount: 6 });
      expect(plan.variants).toHaveLength(available);
      expect(new Set(plan.variants.map(({ reference }) => reference.id)).size).toBe(available);
      expect(
        plan.variants.every(({ reference }) =>
          allowedShotTypes.includes(reference.recipe.shotType.toLowerCase()),
        ),
      ).toBe(true);
      expect(plan.warning).toEqual({ code: "insufficient_matches", requested: 6, available });
    },
  );

  it("requires the confirmed category's own rule and a resolved target", () => {
    expect(
      planVariants({ ...input, categoryRule: { ...input.categoryRule, category: "brooch" } })
        .variants,
    ).toEqual([]);
    expect(
      planVariants({ ...input, product: { ...input.product, targetNeedsConfirmation: true } }),
    ).toEqual({
      variants: [],
      warning: { code: "target_confirmation_required" },
    });
  });

  const quiet = reference("a", "macro", {
    styleTags: ["minimal"],
    moodTags: ["serene"],
    sceneTags: ["matte"],
    camera: { angle: "three-quarter", elevationDegrees: 25 },
  });
  const vivid = reference("b", "macro", {
    styleTags: ["ornate"],
    moodTags: ["dramatic"],
    sceneTags: ["polished"],
    camera: { angle: "three-quarter", elevationDegrees: 55 },
  });
  const rankingInput = { ...input, references: [quiet, vivid], variantCount: 1 };

  it.each([
    {
      rearElevation: 30,
      frontElevation: 80,
      rearReasons: ["camera_elevation"],
      frontReasons: ["camera_direction"],
    },
    {
      rearElevation: 80,
      frontElevation: 30,
      rearReasons: [],
      frontReasons: ["camera_direction", "camera_elevation"],
    },
    {
      rearElevation: 30,
      frontElevation: undefined,
      rearReasons: ["camera_elevation"],
      frontReasons: ["camera_direction"],
    },
  ])(
    "scores direction and elevation separately for rear $rearElevation and front $frontElevation",
    ({ rearElevation, frontElevation, rearReasons, frontReasons }) => {
      const plan = planVariants({
        ...input,
        product: { ...input.product, camera: { angle: "front", elevationDegrees: 30 } },
        references: [
          reference("a-rear", "macro", {
            camera: { angle: "rear", elevationDegrees: rearElevation },
          }),
          reference("b-front", "macro", {
            camera: { angle: "FRONT", elevationDegrees: frontElevation },
          }),
        ],
        variantCount: 2,
      });
      expect(plan.variants.map(({ reference }) => reference.id)).toEqual(["b-front", "a-rear"]);
      expect(plan.variants.map(({ reasons }) => reasons.slice(1).map(({ code }) => code))).toEqual([
        frontReasons,
        rearReasons,
      ]);
      expect(plan.variants[1]?.whyPicked).not.toMatch(/angle|direction/i);
    },
  );

  it.each<{
    name: string;
    first: Partial<PlannerInput>;
    second: Partial<PlannerInput>;
    reason: VariantReason;
    english: string;
  }>([
    {
      name: "product style",
      first: { product: { ...input.product, styleTags: ["minimal"] } },
      second: { product: { ...input.product, styleTags: ["ornate"] } },
      reason: { code: "product_style", values: { tags: ["ornate"] } },
      english: "Shares the product style (ornate)",
    },
    {
      name: "product mood",
      first: { product: { ...input.product, moodTags: ["serene"] } },
      second: { product: { ...input.product, moodTags: ["dramatic"] } },
      reason: { code: "product_mood", values: { tags: ["dramatic"] } },
      english: "Shares the product mood (dramatic)",
    },
    {
      name: "camera elevation",
      first: {
        product: { ...input.product, camera: { angle: "three-quarter", elevationDegrees: 20 } },
      },
      second: {
        product: { ...input.product, camera: { angle: "three-quarter", elevationDegrees: 60 } },
      },
      reason: { code: "camera_elevation", values: { referenceDegrees: 55, productDegrees: 60 } },
      english: "Camera elevation is close",
    },
    {
      name: "brand mood",
      first: { brand: { ...input.brand, mood: ["serene"] } },
      second: { brand: { ...input.brand, mood: ["dramatic"] } },
      reason: { code: "brand_mood", values: { brand: "Studio", tags: ["dramatic"] } },
      english: "Fits the mood for Studio (dramatic)",
    },
    {
      name: "brand preference",
      first: { brand: { ...input.brand, preferredTags: ["matte"] } },
      second: { brand: { ...input.brand, preferredTags: ["polished"] } },
      reason: { code: "brand_preference", values: { brand: "Studio", tags: ["polished"] } },
      english: "Uses details preferred by Studio (polished)",
    },
    {
      name: "recipe tag",
      first: { product: { ...input.product, styleTags: ["minimal", "sculptural"] } },
      second: {
        product: { ...input.product, styleTags: ["minimal", "sculptural"] },
        references: [
          { ...quiet, recipe: { ...quiet.recipe, styleTags: ["ornate"] } },
          { ...vivid, recipe: { ...vivid.recipe, styleTags: ["sculptural"] } },
        ],
      },
      reason: { code: "product_style", values: { tags: ["sculptural"] } },
      english: "Shares the product style (sculptural)",
    },
  ])(
    "adapts the ranking and explains the match when $name changes",
    ({ first, second, reason, english }) => {
      const [before] = planVariants({ ...rankingInput, ...first }).variants;
      const [after] = planVariants({ ...rankingInput, ...second }).variants;
      expect(before?.reference.id).toBe(quiet.id);
      expect(after?.reference.id).toBe(vivid.id);
      expect(after.reasons).toContainEqual(reason);
      expect(after.whyPicked).toContain(english);
      expect(after.whyPicked).toBe(renderVariantReasons(after.reasons));
      expect(after?.whyPicked).not.toBe(before?.whyPicked);
    },
  );
});
