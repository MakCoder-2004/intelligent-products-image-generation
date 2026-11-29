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
    "Product and skin colors outside the brand palette are valid. Do not require recoloring of jewelry, skin or ineligible surfaces.",
    "Give each check a pass, fail or uncertain status and a reason. Return an overall passed boolean and summarize all failures and uncertainties in reasons. Any failed check makes the overall result fail.",
    `Product observations (including uncertainty): ${JSON.stringify(product)}`,
    `Variant generation target:\n${target}`,
  ].join("\n\n");
}
