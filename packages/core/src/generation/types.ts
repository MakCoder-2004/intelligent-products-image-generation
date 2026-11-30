import { z } from "zod";
import { referenceFeedbackSchema } from "../reference-feedback.ts";

const text = z.string().trim().min(1);
const tags = z.array(text);
const cameraSchema = z.object({
  angle: text,
  elevationDegrees: z.number().min(-90).max(90).optional(),
});

export const productObservationSchema = z.object({
  id: text,
  confirmedCategory: text,
  targetNeedsConfirmation: z.boolean().optional(),
  targetDescription: text.optional(),
  description: text,
  evidence: tags.optional(),
  uncertainties: tags.optional(),
  incidentalObjects: tags.optional(),
  shape: text.optional(),
  setting: text.optional(),
  chainType: text.optional(),
  metal: text.optional(),
  metalColor: text.optional(),
  stones: z
    .array(
      z.object({
        description: text.optional(),
        count: z.int().nonnegative().optional(),
        cut: text.optional(),
        color: text.optional(),
      }),
    )
    .optional(),
  styleTags: tags.optional(),
  dominantColors: tags.optional(),
  moodTags: tags.optional(),
  compatibilityTags: tags.optional(),
  camera: cameraSchema.optional(),
});

const paletteSlotSchema = z.enum(["primary", "secondary", "neutral", "accent"]);

export const recolorSlotSchema = z.object({
  kind: z.enum(["background", "fabric", "prop"]),
  surface: text,
  paletteSlot: paletteSlotSchema,
  material: text.optional(),
  status: z.enum(["observed", "uncertain", "absent"]).optional(),
  evidence: text.optional(),
});

export const styleRecipeSchema = z.object({
  shotType: text,
  pose: text.optional(),
  bodyPlacement: text.optional(),
  composition: text,
  lighting: text,
  lightingDirection: text.optional(),
  lightingQuality: text.optional(),
  lightingTemperature: text.optional(),
  camera: cameraSchema.extend({ framing: text.optional(), depthOfField: text.optional() }).optional(),
  surface: text.optional(),
  scene: text.optional(),
  props: tags.optional(),
  styleTags: tags.optional(),
  moodTags: tags.optional(),
  sceneTags: tags.optional(),
  requiredProductTags: tags.optional(),
  excludedProductTags: tags.optional(),
  preserveMaterials: tags.optional(),
  recolorSlots: z.array(recolorSlotSchema).optional(),
  hasText: z.boolean().optional(),
  hasWatermark: z.boolean().optional(),
});

export const referenceSchema = z.object({
  id: text,
  categories: tags,
  recipe: styleRecipeSchema,
  reviewFeedback: referenceFeedbackSchema.optional(),
});

export const brandIdentitySchema = z.object({
  name: text,
  palette: z.partialRecord(paletteSlotSchema, text),
  mood: tags.optional(),
  preferredTags: tags.optional(),
  avoidedTags: tags.optional(),
  do: tags.optional(),
  dont: tags.optional(),
  preserveMaterials: tags.optional(),
});

export const categoryShotRuleSchema = z.object({
  category: text,
  shots: z.array(
    z.object({
      shotType: text,
      allowedBodyPlacements: tags.optional(),
      preferredProps: tags.optional(),
    }),
  ),
});

export const plannerInputSchema = z.object({
  product: productObservationSchema,
  references: z.array(referenceSchema),
  brand: brandIdentitySchema,
  categoryRule: categoryShotRuleSchema,
  allowedShotTypes: tags.optional(),
  variantCount: z.int().min(1).max(6).optional(),
});

const variantReasonSchema = z.discriminatedUnion("code", [
  z.object({
    code: z.literal("category_match"),
    values: z.object({ category: text, shotType: text }),
  }),
  z.object({ code: z.literal("product_features"), values: z.object({ tags }) }),
  z.object({ code: z.literal("product_style"), values: z.object({ tags }) }),
  z.object({ code: z.literal("product_mood"), values: z.object({ tags }) }),
  z.object({ code: z.literal("category_prop_preference"), values: z.object({ tags }) }),
  z.object({ code: z.literal("brand_mood"), values: z.object({ brand: text, tags }) }),
  z.object({ code: z.literal("brand_preference"), values: z.object({ brand: text, tags }) }),
  z.object({ code: z.literal("camera_direction"), values: z.object({ direction: text }) }),
  z.object({
    code: z.literal("camera_elevation"),
    values: z.object({ referenceDegrees: z.number(), productDegrees: z.number() }),
  }),
  z.object({ code: z.literal("shot_diversity"), values: z.object({ shotType: text }) }),
]);

const plannedVariantSchema = z.object({
  reference: referenceSchema,
  whyPicked: text,
  reasons: z.array(variantReasonSchema),
});

export const providerIdSchema = z.enum(["openai", "codex"]);

export const promptInputSchema = z.object({
  product: productObservationSchema,
  variant: plannedVariantSchema.partial({ reasons: true }),
  brand: brandIdentitySchema,
  provider: providerIdSchema,
  batchColorPosition: z.int().min(1).max(6).optional(),
});

const providerBudgetSchema = z.object({
  // Use integer microdollars so equality at the cap is exact.
  capMicros: z.int().nonnegative(),
  spentMicros: z.int().nonnegative(),
  estimatedCallCostMicros: z.int().nonnegative(),
});

export const providerStateSchema = z.object({
  batchProvider: providerIdSchema,
  fallbackProvider: providerIdSchema.optional(),
  budgets: z.partialRecord(providerIdSchema, providerBudgetSchema),
  disabledProviders: z.array(providerIdSchema).optional(),
  maxRetries: z.int().nonnegative(),
  baseDelayMs: z.int().min(1).max(2_147_483_647),
});

export const providerErrorSchema = z.enum([
  "QuotaExceeded",
  "BillingError",
  "RateLimited",
  "Transient",
  "InvalidOutput",
]);

export const providerEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("beforeCall"), provider: providerIdSchema.optional() }),
  z.object({
    type: z.literal("failure"),
    provider: providerIdSchema,
    error: providerErrorSchema,
    retriesUsed: z.int().nonnegative(),
  }),
]);

export type ProductObservation = z.infer<typeof productObservationSchema>;
export type StyleRecipe = z.infer<typeof styleRecipeSchema>;
export type Reference = z.infer<typeof referenceSchema>;
export type BrandIdentity = z.infer<typeof brandIdentitySchema>;
export type CategoryShotRule = z.infer<typeof categoryShotRuleSchema>;
export type PlannerInput = z.infer<typeof plannerInputSchema>;
export type VariantReason = z.infer<typeof variantReasonSchema>;
export type PlannedVariant = z.infer<typeof plannedVariantSchema>;
export type PromptInput = z.infer<typeof promptInputSchema>;
export type ProviderId = z.infer<typeof providerIdSchema>;
export type ProviderState = z.infer<typeof providerStateSchema>;
export type ProviderEvent = z.infer<typeof providerEventSchema>;
export type ProviderError = z.infer<typeof providerErrorSchema>;

export type VariantPlan = {
  variants: PlannedVariant[];
  warning?:
    | { code: "target_confirmation_required" }
    | { code: "insufficient_matches"; requested: number; available: number };
};

export type BatchProviderSwitch = {
  from: ProviderId;
  to: ProviderId;
  reason: "QuotaExceeded" | "BillingError" | "budget_cap";
};

export type ProviderDecision = {
  action: "call" | "retry" | "fallback" | "switch" | "stop";
  provider: ProviderId;
  reason: string;
  delayMs?: number;
  batchSwitch?: BatchProviderSwitch;
  disableProvider?: ProviderId;
};
