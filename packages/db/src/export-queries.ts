import { migrateDocument } from "@ipig/canvas/schema";
import { exportScopeSchema, resolveEditedFormats, storedExportOptionsSchema, type ExportOptions, type ExportScope, type StoredExportOptions } from "@ipig/core";
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { fromDrizzle } from "pg-boss";
import type { Database } from "./index.ts";
import { canvasExportDesign } from "./canvas-queries.ts";
import { enqueueJob, type createBoss } from "./jobs.ts";
import { latestAttemptDecision } from "./review-queries.ts";
import { attempts, batches, canvasDesigns, categories, designVersions, exports, products, qcResults, references, variants } from "./schema.ts";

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
      baseDocument: canvasDesigns.baseDocument,
    },
    document: designVersions.document,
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
    .leftJoin(designVersions, and(
      eq(designVersions.designId, canvasDesigns.id),
      eq(designVersions.number, canvasDesigns.currentVersion),
    ))
    .innerJoinLateral(current, sql`true`)
    .where(and(scopeFilter(brandId, scope), reviewableResult(), eq(current.action, "approve")))
    .orderBy(asc(products.sku), asc(variants.position), asc(variants.id));
  return rows.flatMap(({ output, design, document, ...row }) => {
    if (!output) return [];
    const edited = design && document ? migrateDocument(document) : undefined;
    return [{
      ...row, output,
      design: design && edited ? { ...canvasExportDesign({ ...design, document: edited }), document: edited } : undefined,
    }];
  });
}

export type ExportItem = Awaited<ReturnType<typeof getExportItems>>[number];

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

export async function lockExportBatches(db: Database, brandId: string, scope: ExportScope) {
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

function snapshotApprovals(items: ExportItem[], options: ExportOptions): Approval[] {
  return items.map(({ variantId, attemptId, decisionId, design }) => ({
    variantId, attemptId, decisionId,
    ...(design && resolveEditedFormats(design, options).length > 0 && {
      edit: { id: design.id, revision: design.revision },
    }),
  }));
}

function includesApprovals(current: Approval[], exported: Approval[]) {
  const byVariant = new Map(current.map((item) => [item.variantId, item]));
  return exported.every(({ variantId, attemptId, decisionId, edit }) => {
    const item = byVariant.get(variantId);
    return item?.attemptId === attemptId && item.decisionId === decisionId &&
      item.edit?.id === edit?.id && item.edit?.revision === edit?.revision;
  });
}

export async function exportApprovalsAreCurrent(db: Database, row: ExportRow) {
  const { data: options } = storedExportOptionsSchema.safeParse(row.options);
  if (!options?.approvals || options.approvals.length !== row.total) return false;
  const current = await getExportItems(db, row.brandId, storedExportScope(row), options.content !== "original");
  return includesApprovals(snapshotApprovals(current, options), options.approvals);
}

export function publishExport(
  db: Database, row: ExportRow, stagingKey: string, options: ExportOptions, items: ExportItem[], itemCount: number,
) {
  return db.transaction(async (tx) => {
    const scope = storedExportScope(row);
    await lockExportBatches(tx, row.brandId, scope);
    const latest = await getExportItems(tx, row.brandId, scope, options.content !== "original");
    const approvals = snapshotApprovals(items, options);
    if (latest.length !== items.length || !includesApprovals(snapshotApprovals(latest, options), approvals)) {
      return "stale";
    }
    const published = await tx.update(exports).set({
      status: "ready", fileKey: stagingKey, stagingKey: null, done: items.length, total: items.length, itemCount,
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
