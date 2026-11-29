import { z } from "zod";
import { canvasSizeSchema, imageKeySchema } from "./schema.ts";

export const editOperationSchema = z.enum(["edit", "relight", "extend"]);
export type EditOperation = z.infer<typeof editOperationSchema>;
const fraction = z.number().min(0).max(1);
export const maskBoundsSchema = z
  .strictObject({ x: fraction, y: fraction, width: fraction, height: fraction })
  .refine(
    ({ x, y, width, height }) =>
      width > 0 && height > 0 && x + width <= 1.000001 && y + height <= 1.000001,
  );
export type MaskBounds = z.infer<typeof maskBoundsSchema>;

const editCommon = {
  id: z.uuid(),
  revision: z.uuid(),
  provider: z.enum(["openai", "codex"]),
};
const instruction = z.string().trim().min(1).max(1000);
export const canvasEditRequestSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    ...editCommon,
    operation: z.literal("edit"),
    instruction,
    mask: z.base64().max(400_000).optional(),
  }),
  z.strictObject({
    ...editCommon,
    operation: z.literal("relight"),
    instruction,
    mask: z.base64().max(400_000).optional(),
  }),
  z.strictObject({
    ...editCommon,
    operation: z.literal("extend"),
    size: canvasSizeSchema,
  }),
]);
export type CanvasEditRequest = z.infer<typeof canvasEditRequestSchema>;

export const storedCanvasEditSchema = z
  .strictObject({
    provider: editCommon.provider,
    operation: editOperationSchema,
    instruction: instruction.optional(),
    size: canvasSizeSchema.optional(),
    mask: z.strictObject({ key: imageKeySchema, bounds: maskBoundsSchema }).optional(),
  })
  .refine((input) =>
    input.operation === "extend" ? !!input.size && !input.mask : !!input.instruction,
  );
export type StoredCanvasEdit = z.infer<typeof storedCanvasEditSchema>;

export const canvasEditErrorSchema = z.enum([
  "QuotaExceeded",
  "BillingError",
  "BudgetCapReached",
  "RateLimited",
  "Transient",
  "InvalidOutput",
  "NeedsReconciliation",
  "JobFailed",
]);
export const canvasEditStatusSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(["queued", "completed", "failed"]),
  error: canvasEditErrorSchema.nullable(),
  operation: editOperationSchema,
});
export type CanvasEditStatus = z.infer<typeof canvasEditStatusSchema>;

export const canvasProvenanceSchema = z.strictObject({
  provider: editCommon.provider,
  model: z.string().trim().min(1).max(200).optional(),
  estimatedCostUsd: z.number().nonnegative().optional(),
  attempts: z.number().int().positive().optional(),
  qc: z
    .strictObject({
      status: z.enum(["passed", "failed"]),
      score: z.number().int().min(0).max(100).optional(),
      reasons: z.array(z.string()).optional(),
    })
    .optional(),
});
export type CanvasProvenance = z.infer<typeof canvasProvenanceSchema>;
