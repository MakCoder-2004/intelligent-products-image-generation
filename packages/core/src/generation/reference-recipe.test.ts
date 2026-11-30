import { describe, expect, test } from "vitest";
import { composePrompt } from "./prompt.ts";
import { composeReferenceRecipePrompt, handChainPlacementSceneTag, referenceRecipeSchema } from "./reference-recipe.ts";
import { referenceSchema } from "./types.ts";

const paper = {
  shotType: "Flat lay",
  pose: null,
  bodyPlacement: null,
  surface: "Matte paper sweep",
  scene: "Seamless paper backdrop",
  props: [],
  lighting: "Soft side light",
  lightingDirection: "From the upper edge",
  lightingQuality: "Diffuse",
  lightingTemperature: "Neutral",
  camera: { angle: "Top down", framing: "Tight crop", depthOfField: "Deep" },
  moodTags: ["quiet"],
  composition: "Diagonal placement with negative space",
  suitableCategories: ["chain-bracelet"],
  hasText: false,
  hasWatermark: false,
  recolorSlots: [
    {
      kind: "background",
      surface: "Matte paper",
      paletteSlot: "neutral",
      status: "observed",
      evidence: "Unbroken matte texture at the edge of the frame",
    },
    { kind: "fabric", surface: "Velvet fabric", paletteSlot: "secondary", status: "absent" },
    {
      kind: "prop",
      surface: "Pedestal",
      paletteSlot: "accent",
      status: "uncertain",
      material: "alabaster",
    },
  ],
} satisfies ReturnType<typeof referenceRecipeSchema.parse>;

const worn = {
  ...paper,
  shotType: "On neck / collarbone",
  pose: "Shoulders angled with head out of frame",
  bodyPlacement: "collarbone",
  surface: null,
  scene: "Close crop of the upper body against a dark backdrop",
  lighting: "Warm hard light with a strong shadow",
  lightingQuality: "Hard",
  lightingTemperature: "Warm",
  camera: {
    angle: "Eye level",
    elevationDegrees: 5,
    framing: "From chin to shoulder",
    depthOfField: "Shallow",
  },
  suitableCategories: ["necklace"],
  hasText: true,
  hasWatermark: true,
  recolorSlots: [
    {
      kind: "fabric",
      surface: "Linen collar",
      paletteSlot: "primary",
      status: "observed",
      evidence: "Visible weave and sewn seam",
      material: "linen",
    },
  ],
} satisfies ReturnType<typeof referenceRecipeSchema.parse>;

describe("reference extraction recipes", () => {
  test.each([paper, worn])("accepts staging fields for $shotType", (sample) => {
    expect(referenceRecipeSchema.parse(sample)).toEqual(sample);
  });

  test.each([
    '{"shotType":',
    { ...paper, composition: " " },
    { ...paper, camera: { angle: "Overhead" } },
    { ...paper, hasWatermark: "no" },
    { ...paper, requiredProductTags: ["gold setting"] },
    { ...paper, recolorSlots: [{ ...paper.recolorSlots[0], evidence: undefined }] },
    { ...paper, recolorSlots: [{ ...paper.recolorSlots[0], status: undefined }] },
    { ...paper, recolorSlots: [{ ...paper.recolorSlots[0], kind: "skin" }] },
  ])("rejects malformed output or unsupported inferences %#", (output) => {
    expect(referenceRecipeSchema.safeParse(output).success).toBe(false);
  });

  test("only observed surfaces reach the generation recolor instructions", () => {
    const recipe = referenceRecipeSchema.parse(paper);
    const reference = referenceSchema.parse({
      id: "paper",
      categories: recipe.suitableCategories,
      recipe: { ...recipe, pose: undefined, bodyPlacement: undefined },
    });
    const prompt = composePrompt({
      provider: "openai",
      product: {
        id: "p",
        confirmedCategory: "chain-bracelet",
        description: "Single chain bracelet",
      },
      variant: { reference, whyPicked: "Category match" },
      brand: {
        name: "Studio",
        palette: { neutral: "warm gray", secondary: "navy", accent: "green" },
      },
    });
    expect(prompt).toContain("Recolor the existing Matte paper (background) to warm gray");
    expect(prompt).not.toMatch(/Velvet fabric|Pedestal|alabaster|navy|green/);
    expect(prompt).toContain("Lighting direction: From the upper edge");
    expect(prompt).toContain("Depth of field: Deep");
  });

  test("extraction requests visible evidence and staging-compatible category rules", () => {
    const prompt = composeReferenceRecipePrompt([
      { category: "ring", shots: [{ shotType: "On finger", allowedBodyPlacements: ["finger"] }] },
    ]);
    expect(prompt).toContain('"allowedBodyPlacements":["finger"]');
    expect(prompt).toContain("Use only the exact category slugs listed below");
    expect(prompt).toContain("use an allowed bodyPlacement label when it is visibly supported");
    expect(prompt).toContain("Keep details about the position and framing in pose and composition");
    expect(composeReferenceRecipePrompt([])).toContain("Return [] for suitableCategories");
    expect(prompt).not.toContain(handChainPlacementSceneTag);
    expect(composeReferenceRecipePrompt([{
      category: "hand-chain",
      shots: [{ shotType: "Worn on back of hand", allowedBodyPlacements: ["back of hand"] }],
    }])).toContain(handChainPlacementSceneTag);
    expect(prompt).toContain("fabric and props only when they are visibly present");
    expect(prompt).toContain(
      "Ignore the reference's jewelry, lettering, logos and watermarks as generation requirements",
    );
  });
});
