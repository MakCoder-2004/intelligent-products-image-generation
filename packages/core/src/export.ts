import { z } from "zod";

// #93 extends this alongside the worker's resolveExportFiles.
export const exportOptionsSchema = z.strictObject({ content: z.literal("original") });
export type ExportOptions = z.infer<typeof exportOptionsSchema>;

export const exportApprovalSchema = z.strictObject({
  variantId: z.uuid(),
  attemptId: z.uuid(),
  decisionId: z.uuid(),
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
