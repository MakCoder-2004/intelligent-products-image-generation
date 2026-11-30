import { z } from "zod";
import { productObservationSchema } from "./types.ts";

const reasonSchema = z.string().trim().min(1);
const check = z.strictObject({
  status: z.enum(["pass", "fail", "uncertain"]),
  reason: reasonSchema,
});

export const qcResultSchema = z
  .strictObject({
    passed: z.boolean(),
    fidelity: z.strictObject({
      geometry: check,
      stones: check,
      setting: check,
      chain: check,
      metalColor: check,
      stoneColors: check,
      placement: check,
      scale: check,
    }),
    scene: z.strictObject({
      artifacts: check,
      unwantedMarks: check,
      brandColors: check,
    }),
    reasons: z.array(reasonSchema),
  })
  .superRefine((result, context) => {
    const checks = [...Object.values(result.fidelity), ...Object.values(result.scene)];
    if (result.passed && checks.some(({ status }) => status === "fail")) {
      context.addIssue({
        code: "custom",
        path: ["passed"],
        message: "A failed check cannot pass QC",
      });
    }
    if (
      (!result.passed || checks.some(({ status }) => status === "uncertain")) &&
      !result.reasons.length
    ) {
      context.addIssue({
        code: "custom",
        path: ["reasons"],
        message: "Explain failures and uncertainties",
      });
    }
  });

export type QcResult = z.infer<typeof qcResultSchema>;
export const qcPromptPrefix = "Jewelry showcase quality check v1";

const retryHeading = "Quality check corrections for this retry";
const retryCorrections = [
  {
    checks: ["geometry", "chain"],
    instruction: "Match the product photo's overall silhouette and proportions. Preserve any visible band width, number of link rows, link size and spacing, and the visible length and arrangement of any clasp or extension.",
  },
  {
    checks: ["stones", "setting"],
    instruction: "Match the visible stones and their setting to the source photo. Preserve the visible count, shape, position and setting construction.",
  },
  {
    checks: ["metalColor", "stoneColors"],
    instruction: "Keep the original visible metal and stone colors from the product photo. Apply the brand palette only to the eligible scene surfaces.",
  },
  {
    checks: ["placement", "scale"],
    instruction: "Use the planned placement and show the jewelry at a plausible scale with its visible structure in frame.",
  },
  {
    checks: ["artifacts"],
    instruction: "Render a coherent scene with clean edges and natural anatomy where visible.",
  },
  {
    checks: ["unwantedMarks"],
    instruction: "Keep the image clear of text, logos, watermarks and extra jewelry.",
  },
  {
    checks: ["brandColors"],
    instruction: "Apply each specified brand color to its named eligible scene surface. Use the assigned hex as the visible base color while retaining texture, shading, and the original skin and jewelry colors.",
  },
] as const;

export function hasQcMismatch(qc: QcResult) {
  return [...Object.values(qc.fidelity), ...Object.values(qc.scene)].some(({ status }) => status === "fail");
}

export function composeQcRetryPrompt(promptSnapshot: string, qc: QcResult) {
  if (qc.passed || promptSnapshot.includes(`\n\n${retryHeading}\n`)) return promptSnapshot;
  // Only structured failed checks inform the retry. QC prose is never sent as instructions.
  const checks = { ...qc.fidelity, ...qc.scene };
  const corrections = retryCorrections
    .filter(({ checks: keys }) => keys.some((key) => checks[key].status === "fail"))
    .map(({ instruction }) => `- ${instruction}`);
  if (!corrections.length) return promptSnapshot;
  return [
    promptSnapshot,
    [retryHeading, "Use the product photo as the source for visible jewelry details. Keep the original staging plan and leave hidden details unspecified.", ...corrections].join("\n"),
  ].join("\n\n");
}

export function composeQcPrompt(input: {
  product: z.input<typeof productObservationSchema>;
  promptSnapshot: string;
}) {
  const product = productObservationSchema.parse(input.product);
  const target = reasonSchema.parse(input.promptSnapshot);
  return [
    qcPromptPrefix,
    "Image 1 is this variant's product photo and the source of truth for the target jewelry. Image 2 is this variant's generated output.",
    "Assess fidelity separately: geometry, stones (count and cut where visible), setting, chain, metal color, stone colors, category placement and plausible scale.",
    "Ignore incidental objects in image 1. Surface hidden or ambiguous features as uncertain with specific reasons and never certify undocumented details. A visibly inapplicable check may pass with a reason.",
    "Assess the scene separately: artifacts, unwanted text, logos or watermarks, and brand color only on the eligible existing scene surfaces specified in the generation target.",
    "Judge brand colors only against the assignments in this variant's generation target. A natural-color variant with no explicit assignment has no required brand color.",
    "Product and skin colors outside the brand palette are valid. Do not require recoloring of jewelry, skin or ineligible surfaces.",
    "Give each check a pass, fail or uncertain status and a reason. Use fail for a visible mismatch. Any failed check makes the overall result fail. Uncertainty alone does not make the overall result fail. Summarize failures and uncertainties in reasons.",
    `Product observations (including uncertainty): ${JSON.stringify(product)}`,
    `Variant generation target:\n${target}`,
  ].join("\n\n");
}
