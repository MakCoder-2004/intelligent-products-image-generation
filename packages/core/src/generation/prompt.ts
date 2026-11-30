import { promptInputSchema } from "./types.ts";
import type { PromptInput, StyleRecipe } from "./types.ts";

export const generationPromptPrefix = "Jewelry showcase prompt v1";
export type GenerationPromptProfile = "standard" | "evaluation-tuned";

function detail(label: string, value?: string | number | string[]) {
  const content = Array.isArray(value) ? value.join(", ") : value;
  return content === undefined || content === "" ? undefined : `${label}: ${content}`;
}

function cameraDetail(camera: PromptInput["product"]["camera"]) {
  if (!camera) return undefined;
  return camera.elevationDegrees === undefined
    ? camera.angle
    : `${camera.angle} (${camera.elevationDegrees}° elevation)`;
}

type RecolorSlot = NonNullable<StyleRecipe["recolorSlots"]>[number];
type Palette = PromptInput["brand"]["palette"];

function recolorInstruction({ kind, surface }: RecolorSlot, color: string, paletteSlot: keyof Palette) {
  return `Recolor the existing ${surface} (${kind}) to ${color} using the brand's ${paletteSlot} palette slot.`;
}

function observedSlots(slots: RecolorSlot[] = []) {
  return slots.filter(({ status }) => status === undefined || status === "observed");
}

export function composeVariantColorInstructions(slots: RecolorSlot[], palette: Palette, position: number) {
  const eligible = observedSlots(slots);
  if (!eligible.length) return [];
  const colors = new Set<string>();
  const treatments = (["primary", "accent", "neutral", "secondary"] as const).flatMap((slot) => {
    const color = palette[slot];
    if (!color || colors.has(color.toLowerCase())) return [];
    colors.add(color.toLowerCase());
    return [{ slot, color }];
  });
  // A natural scene gives contrast between the first brand treatments without adding any surfaces.
  const sequence = [...treatments.slice(0, 2), null, ...treatments.slice(2)];
  const index = position - 1;
  const treatment = sequence[index % sequence.length];
  if (!treatment) return [];

  const sameSlot = eligible.filter(({ paletteSlot }) => paletteSlot === treatment.slot);
  const preferredKind = treatment.slot === "primary" ? "background" : "prop";
  const preferred = eligible.filter(({ kind }) => kind === preferredKind);
  const candidates = sameSlot.length ? sameSlot : preferred.length ? preferred : eligible;
  const selected = candidates[Math.floor(index / sequence.length) % candidates.length];
  return [recolorInstruction(selected, treatment.color, treatment.slot)];
}

export function composePrompt(input: PromptInput, profile: GenerationPromptProfile = "standard"): string {
  const { product, variant, brand, provider, batchColorPosition } = promptInputSchema.parse(input);
  if (product.targetNeedsConfirmation) {
    throw new Error("Confirm the target jewelry before composing a generation prompt.");
  }

  const { recipe } = variant.reference;
  const tuned = profile === "evaluation-tuned";
  const stoneFacts =
    product.stones?.map((stone, index) => {
      const details = [
        stone.description,
        detail("count", stone.count),
        detail("cut", stone.cut),
        detail("color", stone.color),
      ];
      return detail(
        `Observed stone group ${index + 1}`,
        details.filter((value) => value !== undefined).join(", "),
      );
    }) ?? [];
  const recolorSlots = observedSlots(recipe.recolorSlots);
  const recolorInstructions = batchColorPosition
    ? composeVariantColorInstructions(recolorSlots, brand.palette, batchColorPosition)
    : recolorSlots.flatMap((slot) => {
        const color = brand.palette[slot.paletteSlot];
        return color ? [recolorInstruction(slot, color, slot.paletteSlot)] : [];
      });
  const materials = [
    ...(recipe.preserveMaterials ?? []),
    ...(brand.preserveMaterials ?? []),
    ...recolorSlots.flatMap(({ surface, material }) =>
      material ? [`${surface} (${material})`] : [],
    ),
  ];

  return [
    generationPromptPrefix,
    provider === "codex"
      ? "Use $imagegen once to generate one image. Request 1024 × 1280 pixels."
      : undefined,
    "Use image 1 as the source of truth for the jewelry. Replace the jewelry in image 2 with the exact target piece from image 1. Use image 2 for staging only.",
    "Never change the product's stones, shape, geometry, setting, chain type, metal color or stone colors. Preserve stone count and cut where known, and keep the original metal and material appearance.",
    tuned
      ? "Keep the spacing, openings, and order of visible links and charms, including any open ends or connectors. Leave room in the frame to show those details clearly. Do not fill gaps or substitute a denser link pattern."
      : undefined,
    "Keep skin unchanged. Retain the appearance of existing scene materials. Do not invent fabric or props. Do not add new surfaces.",
    recolorInstructions.length
      ? "Recolor only the listed non-product surfaces already visible in image 2. Keep other surface colors unchanged."
      : "Keep all existing scene colors unchanged.",
    batchColorPosition
      ? recolorInstructions.length
        ? "Use a restrained color treatment for this variant, recoloring only the one assigned scene surface."
        : "Use the reference's natural scene colors for this variant and express the brand mood through lighting and composition."
      : undefined,
    tuned && recolorInstructions.length
      ? "Use each supplied hex as the material's visible base color. Keep natural highlights and shadows, and avoid a lighting cast that shifts the recolored area toward a different hue."
      : undefined,
    "Generate a 4:5 portrait with no text, no logos, and no extra jewelry. These preservation and scene constraints take priority over recipe and brand directions.",
    "",
    detail("Confirmed category", product.confirmedCategory),
    detail("Target jewelry in image 1", product.targetDescription),
    detail("Product observations", product.description),
    detail("Supporting evidence", product.evidence),
    detail("Incidental jewelry and props to ignore in image 1", product.incidentalObjects),
    detail("Shape", product.shape),
    detail("Setting", product.setting),
    detail("Chain type", product.chainType),
    detail("Metal", product.metal),
    detail("Metal color", product.metalColor),
    product.stones?.length === 0 ? "Stones: No stones visible." : undefined,
    ...stoneFacts,
    detail("Product photo camera angle", cameraDetail(product.camera)),
    detail("Observed product style", product.styleTags),
    detail("Observed product colors", product.dominantColors),
    detail("Observed product mood", product.moodTags),
    detail("Uncertain observations (do not treat as facts)", product.uncertainties),
    "Use only visible evidence for jewelry details. Do not guess hidden features or unknown stone counts, cuts or colors.",
    "",
    detail("Why this reference was selected", variant.whyPicked),
    detail("Shot type", recipe.shotType),
    detail("Pose", recipe.pose),
    detail("Body placement", recipe.bodyPlacement),
    detail("Composition", recipe.composition),
    detail("Lighting", recipe.lighting),
    detail("Lighting direction", recipe.lightingDirection),
    detail("Lighting quality", recipe.lightingQuality),
    detail("Lighting temperature", recipe.lightingTemperature),
    detail("Reference camera angle", cameraDetail(recipe.camera)),
    detail("Framing", recipe.camera?.framing),
    detail("Depth of field", recipe.camera?.depthOfField),
    detail("Existing surface", recipe.surface),
    detail("Existing scene", recipe.scene),
    detail("Existing scene details", recipe.sceneTags),
    detail("Existing props", recipe.props),
    detail("Reference style", recipe.styleTags),
    detail("Reference mood", recipe.moodTags),
    "",
    detail("Brand", brand.name),
    detail("Brand mood", brand.mood),
    detail(
      "Brand style notes (apply only to lighting, framing and surfaces already present in the reference; never add surfaces, props, fabric or extra jewelry)",
      brand.do,
    ),
    detail("Avoid", brand.dont),
    "Use the reference style, observed product style and brand mood to guide framing and lighting while keeping the jewelry faithful to image 1.",
    detail("Preserve material appearance where present", [...new Set(materials)]),
    ...recolorInstructions,
  ]
    .filter((line) => line !== undefined)
    .join("\n");
}
