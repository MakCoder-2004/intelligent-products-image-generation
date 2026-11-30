import { z } from "zod";
import { recolorSlotSchema, styleRecipeSchema, type CategoryShotRule } from "./types.ts";

const text = z.string().trim().min(1);
export const referenceRecolorSlotSchema = recolorSlotSchema
  .required({ status: true })
  .refine(({ status, evidence }) => status !== "observed" || !!evidence, {
    message: "Observed recolor surfaces require visible evidence",
    path: ["evidence"],
  });

export const referenceRecipeSchema = styleRecipeSchema
  .omit({ requiredProductTags: true, excludedProductTags: true })
  .extend({
    pose: text.nullable(),
    bodyPlacement: text.nullable(),
    surface: text.nullable(),
    scene: text,
    props: z.array(text),
    lightingDirection: text,
    lightingQuality: text,
    lightingTemperature: text,
    camera: styleRecipeSchema.shape.camera.unwrap().required({ framing: true, depthOfField: true }),
    moodTags: z.array(text),
    recolorSlots: z.array(referenceRecolorSlotSchema),
    suitableCategories: z.array(text),
    hasText: z.boolean(),
    hasWatermark: z.boolean(),
  })
  .strict();

export const referenceRecipePromptPrefix = "Extract a reusable jewelry staging recipe.";
export const handChainPlacementSceneTag = "hand-chain placement visible";

export function composeReferenceRecipePrompt(rules: CategoryShotRule[]) {
  return [
    referenceRecipePromptPrefix,
    "Use the single uploaded reference as evidence for pose, body placement, composition, camera angle, framing, depth of field, lighting direction, quality and temperature, scene, surface, props and mood.",
    "Return JSON in the provided schema. Use null for pose, bodyPlacement or surface when absent or unclear. Say unknown for an unclear camera or lighting detail. Use empty arrays where no observations apply.",
    rules.length
      ? "Choose suitableCategories by staging compatibility. Use only the exact category slugs listed below. Copy a listed shotType that fits the staging and use an allowed bodyPlacement label when it is visibly supported. Keep details about the position and framing in pose and composition. Leave suitableCategories empty if no category fits and describe the shotType in your own words."
      : "The catalog has no categories. Return [] for suitableCategories and describe the shotType in your own words.",
    ...(rules.some(({ category, shots }) => category === "hand-chain" &&
      shots.some(({ shotType }) => shotType.toLowerCase() === "worn on back of hand"))
      ? [`For an on-wrist or on-finger scene, add the scene tag "${handChainPlacementSceneTag}" and include hand-chain among suitableCategories if the back of the same hand, its wrist and a finger are visibly clear enough to show a continuous hand chain. Keep the original wrist or finger shot label. Skip this tag when the path is hidden by fabric, another hand or a closed grip.`]
      : []),
    "Describe fabric and props only when they are visibly present. Do not infer decorative elements from colors or shadows.",
    "Recolor slots are for existing non-product background, fabric or props only. Use observed with concrete visual evidence for an eligible surface you can see, uncertain if evidence is ambiguous, and absent for a candidate surface that is not present. Omit candidates that are irrelevant. Do not assign skin or jewelry to a slot.",
    "Use hasText and hasWatermark only to record their presence. Ignore the reference's jewelry, lettering, logos and watermarks as generation requirements. Do not describe its stones, setting, shape, chain type or metal color, or use them as suitability criteria.",
    JSON.stringify(rules),
  ].join("\n");
}
