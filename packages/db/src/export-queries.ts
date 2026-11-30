import type { CanvasDocument } from "@ipig/canvas/schema";
import { exportScopeSchema, resolveEditedFormats, storedExportOptionsSchema, type ExportDesign, type ExportOptions, type ExportScope, type StoredExportOptions } from "@ipig/core";
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { fromDrizzle } from "pg-boss";
import type { Database } from "./index.ts";
import { canvasExportDesign, getCanvasDesign, lockCanvasBrand } from "./canvas-queries.ts";
import { enqueueJob, type createBoss } from "./jobs.ts";
import { latestAttemptDecision } from "./review-queries.ts";
import { attempts, batches, canvasDesigns, categories, exports, products, qcResults, references, variants } from "./schema.ts";

type ExportRow = typeof exports.$inferSelect;

export function storedExportScope({ batchId, variantIds }: ExportRow) {
  return exportScopeSchema.parse(batchId
    ? { kind: "batch", batchId }
    : { kind: "selection", variantIds });
}

function scopeFilter(brandId: string, scope: ExportScope) {
  return and(eq(batches.brandId, brandId), scope.kind === "batch"
    ? eq(batches.id, scope.batchId)
    : inArray(variants.id, scope.variantIds));
}

function reviewableResult() {
  return and(inArray(variants.status, ["review", "completed"]), isNotNull(attempts.output));
}

export async function getExportSummary(db: Database, brandId: string, scope: ExportScope) {
  const current = latestAttemptDecision(db, variants.id, variants.selectedAttemptId).as("export_decision");
  const rows = await db.select({
    productId: variants.productId,
    batch: batches.name,
    output: attempts.output,
    action: current.action,
  }).from(variants)
    .innerJoin(batches, eq(batches.id, variants.batchId))
    .innerJoin(attempts, eq(attempts.id, variants.selectedAttemptId))
    .leftJoinLateral(current, sql`true`)
    .where(and(scopeFilter(brandId, scope), reviewableResult()))
    .orderBy(asc(variants.productId), asc(variants.position), asc(variants.id));
  const approved = rows.filter(({ action }) => action === "approve");
  return {
    batch: scope.kind === "batch" ? rows[0]?.batch ?? null : null,
    count: approved.length,
    productCount: new Set(approved.map(({ productId }) => productId)).size,
    pending: rows.filter(({ action }) => action !== "approve" && action !== "reject").length,
    thumbnails: approved.slice(0, 3).flatMap(({ output }) => output ? [output.thumbnail.key] : []),
  };
}

export async function getExportItems(db: Database, brandId: string, scope: ExportScope, includeEdits = false) {
  const current = latestAttemptDecision(db, variants.id, variants.selectedAttemptId).as("export_decision");
  const history = alias(attempts, "export_attempt_history");
  const rows = await db.select({
    variantId: variants.id,
    attemptId: attempts.id,
    decisionId: current.id,
    approvedAt: current.createdAt,
    sku: products.sku,
    position: variants.position,
    categoryAr: categories.nameAr,
    categoryEn: categories.nameEn,
    batchId: batches.id,
    batch: batches.name,
    referenceId: references.id,
    reference: references.fileName,
    provider: attempts.provider,
    model: attempts.model,
    estimatedCost: attempts.estimatedCostUsd,
    attempts: sql<number>`(${db.select({ count: sql`count(*)::int` })
      .from(history).where(eq(history.variantId, variants.id))})`,
    qcStatus: qcResults.status,
    qcDetails: qcResults.details,
    output: attempts.output,
    design: {
      id: canvasDesigns.id,
      revision: canvasDesigns.revision,
    },
  }).from(variants)
    .innerJoin(batches, eq(batches.id, variants.batchId))
    .innerJoin(products, and(eq(products.id, variants.productId), eq(products.brandId, brandId)))
    .innerJoin(references, and(eq(references.id, variants.referenceId), eq(references.brandId, brandId)))
    .innerJoin(attempts, eq(attempts.id, variants.selectedAttemptId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .leftJoin(qcResults, eq(qcResults.attemptId, attempts.id))
    .leftJoin(canvasDesigns, includeEdits ? and(
      eq(canvasDesigns.attemptId, attempts.id),
      eq(canvasDesigns.sourceKey, sql`${attempts.output}->>'key'`),
    ) : sql`false`)
    .innerJoinLateral(current, sql`true`)
    .where(and(scopeFilter(brandId, scope), reviewableResult(), eq(current.action, "approve")))
    .orderBy(asc(products.sku), asc(variants.position), asc(variants.id));
  return rows.flatMap(({ output, ...row }) => output ? [{ ...row, output }] : []);
}

export type ExportItem = Awaited<ReturnType<typeof getExportItems>>[number];
export type ExportEdit = { design: ExportDesign; document: CanvasDocument };

export async function loadExportEdit(db: Database, design: NonNullable<ExportItem["design"]>): Promise<ExportEdit | undefined> {
  const current = await getCanvasDesign(db, design.id, design.revision);
  return current && { design: canvasExportDesign(current), document: current.document };
}

export async function getBrandExport(db: Database, brandId: string, id: string) {
  const [row] = await db.select().from(exports).where(and(eq(exports.id, id), eq(exports.brandId, brandId)));
  return row;
}

export function listBrandExports(db: Database, brandId: string, limit: number) {
  return db.select({ id: exports.id, createdAt: exports.createdAt })
    .from(exports).where(eq(exports.brandId, brandId))
    .orderBy(desc(exports.createdAt), desc(exports.id)).limit(limit);
}

export async function requestExport(
  db: Database, boss: ReturnType<typeof createBoss>, brandId: string,
  id: string, scope: ExportScope, options: ExportOptions,
) {
  return db.transaction(async (tx) => {
    if (await getBrandExport(tx, brandId, id)) return id;
    const { count } = await getExportSummary(tx, brandId, scope);
    if (!count) return;
    const [row] = await tx.insert(exports).values({
      id, brandId, options, total: count,
      ...(scope.kind === "batch" ? { batchId: scope.batchId } : { variantIds: scope.variantIds }),
    }).onConflictDoNothing().returning({ id: exports.id });
    if (!row) return (await getBrandExport(tx, brandId, id))?.id;
    await enqueueJob(boss, "export-zip", { exportId: id }, { id, db: fromDrizzle(tx, sql) });
    return id;
  });
}

export function claimExport(db: Database, id: string, runId: string, cleanup: (row: ExportRow) => Promise<void>) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(exports).where(eq(exports.id, id)).for("update");
    if (!row || row.status === "ready" || row.status === "failed") return;
    if (row.stagingKey) await cleanup(row);
    const options = exportBuildOptions(storedExportOptionsSchema.parse(row.options));
    const stagingKey = `${row.brandId}/exports/${id}/staging/${runId}.zip`;
    await tx.update(exports).set({ status: "running", stagingKey, options, done: 0 }).where(eq(exports.id, id));
    return { row, stagingKey, options };
  });
}

export async function recordExportUpload(
  db: Database, id: string, stagingKey: string, options: ExportOptions, uploadId: string,
) {
  const [saved] = await db.update(exports).set({ options: { ...options, uploadId } })
    .where(and(eq(exports.id, id), eq(exports.stagingKey, stagingKey), eq(exports.status, "running")))
    .returning({ id: exports.id });
  if (!saved) throw new Error("Export run was superseded");
}

export async function updateExportProgress(
  db: Database, id: string, stagingKey: string, done: number, total: number,
) {
  const changed = await db.update(exports).set({ done, total })
    .where(and(eq(exports.id, id), eq(exports.stagingKey, stagingKey), eq(exports.status, "running")))
    .returning({ id: exports.id });
  if (!changed.length) throw new Error("Export run was superseded");
}

export async function lockExportScope(db: Database, brandId: string, scope: ExportScope, options: ExportOptions) {
  // Take the canvas lock first, matching the lock order used when applying a template.
  if (options.content !== "original") await lockCanvasBrand(db, brandId, "no key update");
  // Review writes and generation lock the batch before changing decisions or selected attempts.
  await db.select({ id: batches.id }).from(batches)
    .where(and(eq(batches.brandId, brandId), scope.kind === "batch"
      ? eq(batches.id, scope.batchId)
      : inArray(batches.id, db.select({ id: variants.batchId }).from(variants)
        .where(inArray(variants.id, scope.variantIds)))))
    .orderBy(asc(batches.id)).for("share");
}

export function exportBuildOptions({ content, formats }: StoredExportOptions): ExportOptions {
  return { content, ...(formats && { formats }) };
}

type Approval = NonNullable<StoredExportOptions["approvals"]>[number];
export type ExportManifestEntry = Omit<Approval, "edit"> & { design?: ExportDesign };

function sameApproval(item: ExportItem | undefined, approval: Approval): item is ExportItem {
  return item?.attemptId === approval.attemptId && item.decisionId === approval.decisionId;
}

function sameDesign(current: ExportItem["design"], exported: Approval["edit"]) {
  return current?.id === exported?.id && current?.revision === exported?.revision;
}

export async function exportApprovalsAreCurrent(db: Database, row: ExportRow) {
  const { data: options } = storedExportOptionsSchema.safeParse(row.options);
  if (!options?.approvals || options.approvals.length !== row.total) return false;
  const current = await getExportItems(db, row.brandId, storedExportScope(row), options.content !== "original");
  const byVariant = new Map(current.map((item) => [item.variantId, item]));
  for (const approval of options.approvals) {
    const item = byVariant.get(approval.variantId);
    if (!sameApproval(item, approval)) return false;
    if (approval.edit) {
      if (!sameDesign(item.design, approval.edit)) return false;
    } else if (item.design) {
      const edit = await loadExportEdit(db, item.design);
      if (!edit || resolveEditedFormats(edit.design, options).length) return false;
    }
  }
  return true;
}

export function publishExport(
  db: Database, row: ExportRow, stagingKey: string, options: ExportOptions, manifest: ExportManifestEntry[], itemCount: number,
) {
  return db.transaction(async (tx) => {
    const scope = storedExportScope(row);
    await lockExportScope(tx, row.brandId, scope, options);
    const latest = await getExportItems(tx, row.brandId, scope, options.content !== "original");
    const byVariant = new Map(latest.map((item) => [item.variantId, item]));
    if (latest.length !== manifest.length || !manifest.every((entry) => {
      const item = byVariant.get(entry.variantId);
      return sameApproval(item, entry) && sameDesign(item.design, entry.design);
    })) {
      return "stale";
    }
    const approvals = manifest.map<Approval>(({ variantId, attemptId, decisionId, design }) => ({
      variantId, attemptId, decisionId,
      ...(design && resolveEditedFormats(design, options).length > 0 && {
        edit: { id: design.id, revision: design.revision },
      }),
    }));
    const published = await tx.update(exports).set({
      status: "ready", fileKey: stagingKey, stagingKey: null, done: manifest.length, total: manifest.length, itemCount,
      options: { ...options, approvals },
    }).where(and(eq(exports.id, row.id), eq(exports.stagingKey, stagingKey), eq(exports.status, "running")))
      .returning({ id: exports.id });
    return published.length ? "ready" : "superseded";
  });
}

export async function failExport(
  db: Database, id: string, error: NonNullable<ExportRow["error"]>, stagingKey?: string,
) {
  const [row] = await db.update(exports).set({ status: "failed", error })
    .where(and(eq(exports.id, id), or(eq(exports.status, "queued"), eq(exports.status, "running")),
      stagingKey ? eq(exports.stagingKey, stagingKey) : undefined))
    .returning();
  return row;
}
