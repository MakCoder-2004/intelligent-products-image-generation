import { z } from "zod";
import { productObservationSchema, providerIdSchema } from "./generation/types.ts";

export const productCategorySchema = z.enum([
  "ring",
  "anklet",
  "chain-bracelet",
  "hand-chain",
  "bangle",
  "necklace",
  "natural-stone-necklace",
  "brooch",
]);
export const productLowConfidence = 0.7;
export const productHighConfidence = 0.9;
export const productSkuSchema = z.string().trim().min(1).max(200);

export const productTargetSchema = z.string().trim().min(1).max(500);
const note = productTargetSchema;
const confidence = z.number().min(0).max(1);
export const productAttributesSchema = z.object({
  metalColor: note.nullable(),
  stones: z
    .array(
      z.object({
        type: note.nullable(),
        color: note.nullable(),
        count: z.int().nonnegative().nullable(),
      }),
    )
    .max(30)
    .nullable(),
  style: note.nullable(),
  dominantColors: z.array(note).max(20).nullable(),
  description: note.nullable(),
});

export const productAnalysisSchema = z.object({
  target: z.object({
    description: note,
    confidence,
    evidence: z.array(note).min(1).max(20),
    ambiguous: z.boolean(),
    competingTargets: z.array(note).max(20).optional(),
  }),
  category: z.object({
    suggested: z.enum([...productCategorySchema.options, "unsupported", "uncertain"]),
    confidence,
  }),
  attributes: productAttributesSchema,
  incidental: z.array(z.object({ kind: z.enum(["jewelry", "prop"]), description: note })).max(20),
  uncertainties: z.array(note).max(20),
});

export const productAnalysisJobSchema = z.object({
  source: z.literal("product"),
  brandId: z.uuid(),
  productId: z.uuid(),
  provider: providerIdSchema,
});
export type ProductAnalysisJob = z.infer<typeof productAnalysisJobSchema>;
export type ProductAttributes = z.infer<typeof productAttributesSchema>;
export type ProductAnalysis = z.infer<typeof productAnalysisSchema>;

const job = { jobId: z.uuid(), filename: z.string().min(1).max(255) };
export const productAnalysisStateSchema = z.discriminatedUnion("status", [
  z.object({ ...job, status: z.literal("queued") }),
  z.object({ ...job, status: z.literal("failed"), provider: providerIdSchema.optional() }),
  z.object({
    ...job,
    status: z.literal("completed"),
    analysis: productAnalysisSchema,
    editedAttributes: productAttributesSchema.optional(),
    resolvedTarget: productTargetSchema.optional(),
  }),
]);
export type ProductAnalysisState = z.infer<typeof productAnalysisStateSchema>;

export const legacyProductAttributesSchema = z.object({
  metal: z.string().optional(),
  stones: z.array(z.string()).optional(),
  style: z.string().optional(),
  colors: z.array(z.string()).optional(),
  description: z.string().optional(),
});
export type LegacyProductAttributes = z.infer<typeof legacyProductAttributesSchema>;

export function productNameFromFilename(filename: string) {
  return filename.replace(/\.[^.]+$/, "").trim();
}

export function productTargetNeedsConfirmation(
  analysis: ProductAnalysis,
  resolvedTarget?: string,
) {
  return !resolvedTarget && (analysis.target.ambiguous || !!analysis.target.competingTargets?.length);
}

export function productObservationFromSaved(input: {
  id: string;
  sku: string;
  confirmedCategory: string;
  attributes: LegacyProductAttributes | ProductAnalysisState;
}) {
  const { id, confirmedCategory, sku, attributes } = input;
  if (!("status" in attributes)) {
    const style = attributes.style?.trim();
    return productObservationSchema.parse({
      id,
      confirmedCategory,
      description: attributes.description?.trim() || sku,
      metal: attributes.metal?.trim() || undefined,
      stones: attributes.stones
        ?.map((stone) => stone.trim())
        .filter(Boolean)
        .map((description) => ({ description })),
      styleTags: style ? [style] : undefined,
      dominantColors: attributes.colors?.map((color) => color.trim()).filter(Boolean),
    });
  }
  const state = productAnalysisStateSchema.parse(attributes);
  if (state.status !== "completed") throw new Error("Product analysis is incomplete");
  const { analysis, editedAttributes, resolvedTarget } = state;
  const targetNeedsConfirmation = productTargetNeedsConfirmation(analysis, resolvedTarget);
  const modelMatchesTarget =
    !targetNeedsConfirmation && (!resolvedTarget || resolvedTarget === analysis.target.description);
  const targetDescription = resolvedTarget ?? analysis.target.description;
  const saved = editedAttributes ?? (modelMatchesTarget ? analysis.attributes : undefined);
  return productObservationSchema.parse({
    id,
    confirmedCategory,
    targetNeedsConfirmation,
    targetDescription,
    description: saved?.description ?? targetDescription,
    evidence: modelMatchesTarget ? analysis.target.evidence : undefined,
    uncertainties: modelMatchesTarget ? analysis.uncertainties : undefined,
    incidentalObjects: modelMatchesTarget
      ? analysis.incidental.map(({ description }) => description)
      : undefined,
    metalColor: saved?.metalColor ?? undefined,
    stones: saved?.stones?.map(({ type, color, count }) => ({
      description: type ?? undefined,
      color: color ?? undefined,
      count: count ?? undefined,
    })),
    styleTags: saved?.style ? [saved.style] : undefined,
    dominantColors: saved?.dominantColors ?? undefined,
  });
}

export const productAnalysisPrompt = `Analyze the jewelry in the supplied product photo for image generation.
Identify the likely target from visible focus, framing, relative prominence and component continuity. Treat physically connected or clearly coordinated components that form one piece as a coherent assembly. Explain the evidence for your choice. Describe competing targets and mark the target ambiguous if the photo does not identify one reliably. List incidental jewelry and props separately and exclude them from target attributes.
Classify the likely target separately into exactly one of these slugs: ${productCategorySchema.options.join(", ")}. Use "unsupported" for a clear target outside the taxonomy and "uncertain" when the evidence is insufficient to classify it. Give independent confidence scores for target identification and category classification from 0 to 1.
Describe only visible facts about the target: apparent metal color, stone groups with type, color and count, style, dominant colors and a short description. Do not infer metal composition, stone material or hidden features from appearance alone. Use null for unknown fields, including a stone count if not fully visible and the stones list if presence is unclear. Use an empty stones list only if no stones are visible on a sufficiently visible piece. Record unresolved details in uncertainties.`;

export function productAnalysisPromptForFake(filename: string) {
  const fixture = /-(unsupported|ambiguous)(?=\.[^.]+$)/i.exec(filename)?.[1]?.toLowerCase();
  return fixture ? `${productAnalysisPrompt}\nFake fixture: ${fixture}` : productAnalysisPrompt;
}
