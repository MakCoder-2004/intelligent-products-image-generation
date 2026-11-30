import { z } from "zod";

export const exportContents = ["original", "edited", "both"] as const;
const dimension = z.number().int().min(1).max(4096);
const exportFormatSchema = z.strictObject({ width: dimension, height: dimension });
export type ExportFormat = z.infer<typeof exportFormatSchema>;
export const exportOptionsSchema = z.strictObject({
  content: z.enum(exportContents),
  formats: z.array(exportFormatSchema).nonempty().optional(),
});
export type ExportOptions = z.infer<typeof exportOptionsSchema>;

export const exportApprovalSchema = z.strictObject({
  variantId: z.uuid(),
  attemptId: z.uuid(),
  decisionId: z.uuid(),
  edit: z.strictObject({ id: z.uuid(), revision: z.uuid() }).optional(),
});

export const storedExportOptionsSchema = exportOptionsSchema.extend({
  approvals: z.array(exportApprovalSchema).nonempty().optional(),
  uploadId: z.string().min(1).optional(),
});
export type StoredExportOptions = z.infer<typeof storedExportOptionsSchema>;

export const exportScopeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("batch"), batchId: z.uuid() }),
  z.strictObject({
    kind: z.literal("selection"),
    variantIds: z.array(z.uuid()).nonempty().max(10_000)
      .refine((ids) => new Set(ids).size === ids.length),
  }),
]);
export type ExportScope = z.infer<typeof exportScopeSchema>;
