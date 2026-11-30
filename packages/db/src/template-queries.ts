import { createBaseDocument, type CanvasDocument } from "@ipig/canvas/schema";
import { migrateTemplate, type TemplateDocument } from "@ipig/canvas/templates";
import { providerIdSchema } from "@ipig/core";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { fromDrizzle } from "pg-boss";
import { z } from "zod";
import type { Database } from "./index.ts";
import { lockCanvasBrand, nextCanvasVersion } from "./canvas-queries.ts";
import { templateJobPayloadSchema, type createBoss } from "./jobs.ts";
import { batchAllowsSpend } from "./ledger.ts";
import { reviewQcSchema, reviewStateSchema } from "./review-input.ts";
import { getReviewQueue } from "./review-queries.ts";
import {
  attempts,
  batches,
  canvasDesigns,
  canvasEditJobs,
  categories,
  designTemplates,
  designVersions,
  products,
  templateApplicationItems as items,
  templateApplications as applications,
  variants,
} from "./schema.ts";

export const templateNameSchema = z.string().trim().min(1).max(100);
export const templateScopeSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("single"),
    designId: z.uuid(),
    revision: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("batch"),
    batchId: z.uuid(),
    provider: providerIdSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("filtered"),
    filters: z.strictObject({
      batch: z.uuid().optional(),
      category: z.uuid().optional(),
      provider: providerIdSchema.optional(),
      qc: reviewQcSchema.optional(),
      decision: z.union([reviewStateSchema, z.literal("all")]),
    }),
  }),
  z.strictObject({
    type: z.literal("selection"),
    targets: z.array(z.strictObject({ variantId: z.uuid(), attemptId: z.uuid() })).nonempty().max(10_000)
      .refine((targets) => new Set(targets.map(({ variantId }) => variantId)).size === targets.length),
  }),
]);
type Scope = z.infer<typeof templateScopeSchema>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export function listTemplates(db: Database, brandId: string) {
  return db
    .select({
      id: designTemplates.id,
      name: designTemplates.name,
      previewKey: designTemplates.previewKey,
    })
    .from(designTemplates)
    .where(eq(designTemplates.brandId, brandId))
    .orderBy(desc(designTemplates.updatedAt));
}

export async function getTemplate(db: Database, brandId: string, id: string) {
  const [row] = await db
    .select()
    .from(designTemplates)
    .where(and(eq(designTemplates.id, id), eq(designTemplates.brandId, brandId)));
  return row && { ...row, document: migrateTemplate(row.document) };
}

export async function addTemplate(
  db: Database,
  brandId: string,
  template: {
    id: string;
    name: string;
    document: TemplateDocument;
    previewKey: string;
  },
) {
  const [row] = await db
    .insert(designTemplates)
    .values({ ...template, brandId })
    .onConflictDoNothing({ target: [designTemplates.brandId, designTemplates.name] })
    .returning({ id: designTemplates.id });
  return row;
}

export async function renameTemplate(db: Database, brandId: string, id: string, name: string) {
  const [row] = await db
    .update(designTemplates)
    .set({ name })
    .where(and(eq(designTemplates.id, id), eq(designTemplates.brandId, brandId)))
    .returning({ id: designTemplates.id });
  return row;
}

export async function deleteTemplate(db: Database, brandId: string, id: string) {
  const [row] = await db
    .delete(designTemplates)
    .where(and(eq(designTemplates.id, id), eq(designTemplates.brandId, brandId)))
    .returning({ previewKey: designTemplates.previewKey });
  return row;
}

export function enqueueTemplateApplication(
  db: Database,
  boss: ReturnType<typeof createBoss>,
  input: {
    id: string;
    brandId: string;
    templateId: string;
    scope: Scope;
  },
) {
  const { id, brandId, templateId, scope } = input;
  return db.transaction(async (tx) => {
    async function existingRequest() {
      const [existing] = await tx
        .select({
          brandId: applications.brandId,
          templateId: applications.templateId,
          scope: applications.scope,
        })
        .from(applications)
        .where(eq(applications.id, id));
      if (!existing) return;
      const previous = templateScopeSchema.parse(existing.scope);
      return existing.brandId === brandId &&
        existing.templateId === templateId &&
        JSON.stringify(previous) === JSON.stringify(scope)
        ? id
        : null;
    }
    const existing = await existingRequest();
    if (existing !== undefined) return existing ?? undefined;
    const [template] = await tx
      .select()
      .from(designTemplates)
      .where(and(eq(designTemplates.id, templateId), eq(designTemplates.brandId, brandId)))
      .for("key share");
    if (!template) return;
    let targets: Omit<typeof items.$inferInsert, "applicationId">[];
    if (scope.type === "single") {
      const [target] = await tx
        .select({ design: canvasDesigns, batchStatus: batches.status })
        .from(canvasDesigns)
        .leftJoin(variants, eq(canvasDesigns.variantId, variants.id))
        .leftJoin(batches, eq(variants.batchId, batches.id))
        .where(
          and(eq(canvasDesigns.id, scope.designId), eq(canvasDesigns.revision, scope.revision)),
        );
      if (
        !target?.design.sourceKey.startsWith(`${brandId}/`) ||
        (target.batchStatus && !batchAllowsSpend(target.batchStatus))
      ) return;
      const { design } = target;
      targets = [
        {
          designId: design.id,
          expectedRevision: scope.revision,
          variantId: design.variantId,
          attemptId: design.attemptId,
          sourceKey: design.sourceKey,
        },
      ];
    } else if (scope.type === "filtered") {
      const { items: matches } = await getReviewQueue(tx, brandId, scope.filters);
      targets = matches.flatMap(({ id, attemptId, output, batchStatus }) =>
        batchAllowsSpend(batchStatus) && output.key.startsWith(`${brandId}/`)
          ? [{ variantId: id, attemptId, sourceKey: output.key }]
          : [],
      );
    } else {
      const selected = scope.type === "selection"
        ? new Map(scope.targets.map(({ variantId, attemptId }) => [variantId, attemptId]))
        : undefined;
      const rows = await tx
        .select({
          variantId: variants.id,
          attemptId: attempts.id,
          output: attempts.output,
          batchStatus: batches.status,
        })
        .from(variants)
        .innerJoin(batches, eq(variants.batchId, batches.id))
        .innerJoin(
          attempts,
          and(eq(variants.selectedAttemptId, attempts.id), eq(variants.id, attempts.variantId)),
        )
        .where(
          and(
            scope.type === "batch"
              ? eq(batches.id, scope.batchId)
              : inArray(variants.id, scope.targets.map(({ variantId }) => variantId)),
            eq(batches.brandId, brandId),
            eq(attempts.status, "succeeded"),
            scope.type === "batch" && scope.provider ? eq(attempts.provider, scope.provider) : undefined,
            sql`${variants.status} in ('review', 'completed')`,
          ),
        );
      targets = rows.flatMap(({ output, batchStatus, ...target }) =>
        (!selected || selected.get(target.variantId) === target.attemptId) &&
        batchAllowsSpend(batchStatus) && output?.key.startsWith(`${brandId}/`)
          ? [{ ...target, sourceKey: output.key }]
          : [],
      );
    }
    if (!targets.length) return;
    const [created] = await tx
      .insert(applications)
      .values({
        id,
        brandId,
        templateId,
        scope,
        templateName: template.name,
        document: migrateTemplate(template.document),
        total: targets.length,
      })
      .onConflictDoNothing()
      .returning({ id: applications.id });
    if (!created) return (await existingRequest()) ?? undefined;
    const queued = await tx
      .insert(items)
      .values(
        targets.map((target) => ({
          ...target,
          applicationId: id,
        })),
      )
      .returning({ id: items.id });
    const data = templateJobPayloadSchema.parse({ source: "template", applicationId: id });
    const jobs = await boss.insert(
      "apply-template",
      queued.map((item) => ({ id: item.id, data })),
      {
        db: fromDrizzle(tx, sql),
        returnId: true,
      },
    );
    if (jobs?.length !== queued.length)
      throw new Error("Could not enqueue the template application");
    return id;
  });
}

export async function getTemplateApplication(db: Database, brandId: string, id: string) {
  const [app] = await db
    .select({
      id: applications.id,
      templateName: applications.templateName,
      scope: applications.scope,
      status: applications.status,
      total: applications.total,
      done: applications.done,
      failed: applications.failed,
    })
    .from(applications)
    .where(and(eq(applications.id, id), eq(applications.brandId, brandId)));
  return app && { ...app, scope: templateScopeSchema.parse(app.scope) };
}

export function listBatchTemplateApplications(db: Database, brandId: string, batchId: string) {
  return db
    .select({ id: applications.id, name: applications.templateName, status: applications.status })
    .from(applications)
    .where(
      and(eq(applications.brandId, brandId), sql`${applications.scope}->>'batchId' = ${batchId}`),
    )
    .orderBy(desc(applications.createdAt));
}

export function listTemplateResults(db: Database, applicationId: string) {
  return db
    .select({
      id: items.id,
      designId: items.designId,
      thumbnailKey: items.thumbnailKey,
      status: items.status,
      sku: products.sku,
      position: variants.position,
      sourceKey: items.sourceKey,
    })
    .from(items)
    .leftJoin(variants, eq(items.variantId, variants.id))
    .leftJoin(products, eq(variants.productId, products.id))
    .where(eq(items.applicationId, applicationId))
    .orderBy(products.sku, variants.position, items.id);
}

export async function getTemplateWork(db: Database, applicationId: string, itemId: string) {
  const [row] = await db
    .select({
      item: items,
      brandId: applications.brandId,
      scope: applications.scope,
      document: applications.document,
      batchId: batches.id,
      batchStatus: batches.status,
      provider: batches.visionProvider,
      output: attempts.output,
    })
    .from(items)
    .innerJoin(applications, eq(items.applicationId, applications.id))
    .leftJoin(attempts, eq(items.attemptId, attempts.id))
    .leftJoin(variants, eq(items.variantId, variants.id))
    .leftJoin(
      batches,
      and(eq(variants.batchId, batches.id), eq(batches.brandId, applications.brandId)),
    )
    .where(
      and(
        eq(items.id, itemId),
        eq(items.applicationId, applicationId),
        eq(items.status, "queued"),
        eq(applications.status, "running"),
      ),
    );
  if (!row) return;
  const [product] = await db
    .select({
      sku: products.sku,
      nameAr: products.nameAr,
      nameEn: products.nameEn,
      price: products.price,
      category: { nameAr: categories.nameAr, nameEn: categories.nameEn },
    })
    .from(products)
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .where(
      and(
        eq(products.brandId, row.brandId),
        row.item.variantId
          ? eq(products.id, sql`(select product_id from variants where id = ${row.item.variantId})`)
          : sql`${products.image}->>'key' = ${row.item.sourceKey}`,
      ),
    )
    .limit(1);
  return {
    ...row,
    product,
    scope: templateScopeSchema.parse(row.scope),
    document: migrateTemplate(row.document),
  };
}

async function countFinished(tx: Transaction, applicationId: string, failed: boolean) {
  await tx
    .update(applications)
    .set({
      done: sql`${applications.done} + ${Number(!failed)}`,
      failed: sql`${applications.failed} + ${Number(failed)}`,
      status: sql`case when ${applications.done} + ${applications.failed} + 1 = ${applications.total}
      then 'completed' else ${applications.status} end`,
    })
    .where(eq(applications.id, applicationId));
}

export function failTemplateItem(db: Database, applicationId: string, itemId: string) {
  return db.transaction(async (tx) => {
    const [changed] = await tx
      .update(items)
      .set({ status: "failed" })
      .where(
        and(
          eq(items.id, itemId),
          eq(items.applicationId, applicationId),
          eq(items.status, "queued"),
        ),
      )
      .returning({ id: items.id });
    if (changed) await countFinished(tx, applicationId, true);
  });
}

export function completeTemplateItem(
  db: Database,
  input: {
    applicationId: string;
    itemId: string;
    document: CanvasDocument;
    thumbnailKey?: string;
  },
) {
  return db.transaction(async (tx) => {
    const [item] = await tx
      .select()
      .from(items)
      .where(and(eq(items.id, input.itemId), eq(items.applicationId, input.applicationId)))
      .for("update");
    if (item?.status !== "queued") return;
    await lockCanvasBrand(tx, item.sourceKey.split("/")[0]);
    if (item.variantId) {
      const [batch] = await tx
        .select({ status: batches.status })
        .from(batches)
        .innerJoin(variants, eq(batches.id, variants.batchId))
        .where(eq(variants.id, item.variantId))
        .for("update", { of: batches });
      if (batch && !batchAllowsSpend(batch.status)) {
        await tx.update(items).set({ status: "failed" }).where(eq(items.id, item.id));
        await countFinished(tx, item.applicationId, true);
        return;
      }
    }
    const baseDocument = createBaseDocument(item.sourceKey);
    const [created] = item.expectedRevision
      ? []
      : await tx
          .insert(canvasDesigns)
          .values({
            sourceKey: item.sourceKey,
            baseDocument,
            variantId: item.variantId,
            attemptId: item.attemptId,
          })
          .onConflictDoNothing({ target: canvasDesigns.sourceKey })
          .returning();
    const [design] = created
      ? [created]
      : await tx
          .select()
          .from(canvasDesigns)
          .where(eq(canvasDesigns.sourceKey, item.sourceKey))
          .for("update");
    if (
      !design ||
      (item.expectedRevision &&
        (item.designId !== design.id || item.expectedRevision !== design.revision))
    ) {
      await tx.update(items).set({ status: "failed" }).where(eq(items.id, item.id));
      await countFinished(tx, item.applicationId, true);
      return;
    }
    if (created) {
      await tx
        .insert(designVersions)
        .values({ designId: design.id, number: 1, document: baseDocument });
    }
    const version = await nextCanvasVersion(tx, design.id);
    await tx
      .insert(designVersions)
      .values({ designId: design.id, number: version, document: input.document });
    await tx
      .update(canvasDesigns)
      .set({
        currentVersion: version,
        revision: item.id,
        ...(!design.attemptId &&
          item.attemptId && { attemptId: item.attemptId, variantId: item.variantId }),
      })
      .where(eq(canvasDesigns.id, design.id));
    await tx
      .update(items)
      .set({
        status: "applied",
        designId: design.id,
        previousVersion: design.currentVersion,
        appliedVersion: version,
        createdDesign: Boolean(created),
        thumbnailKey: input.thumbnailKey,
      })
      .where(eq(items.id, item.id));
    await countFinished(tx, item.applicationId, false);
    return design.id;
  });
}

export function undoTemplateApplication(db: Database, brandId: string, applicationId: string) {
  return db.transaction(async (tx) => {
    await lockCanvasBrand(tx, brandId);
    const [app] = await tx
      .select()
      .from(applications)
      .where(and(eq(applications.id, applicationId), eq(applications.brandId, brandId)))
      .for("update");
    if (!app || templateScopeSchema.parse(app.scope).type === "single" || app.status === "running")
      return false;
    if (app.status === "undone") return true;
    const applied = await tx
      .select()
      .from(items)
      .where(and(eq(items.applicationId, applicationId), eq(items.status, "applied")))
      .orderBy(items.sourceKey);
    for (const item of applied) {
      const [design] = item.designId
        ? await tx
            .select()
            .from(canvasDesigns)
            .where(eq(canvasDesigns.id, item.designId))
            .for("update")
        : [];
      let reverted = false;
      if (
        design &&
        design.revision === item.id &&
        design.currentVersion === item.appliedVersion &&
        item.previousVersion
      ) {
        const [aiEdit] = await tx
          .select({ id: canvasEditJobs.id })
          .from(canvasEditJobs)
          .where(
            and(
              eq(canvasEditJobs.designId, design.id),
              eq(canvasEditJobs.revision, item.id),
              inArray(canvasEditJobs.status, ["queued", "completed"]),
            ),
          )
          .limit(1);
        if (!aiEdit) {
          if (item.createdDesign)
            await tx.delete(canvasDesigns).where(eq(canvasDesigns.id, design.id));
          else
            await tx
              .update(canvasDesigns)
              .set({ currentVersion: item.previousVersion, revision: sql`gen_random_uuid()` })
              .where(eq(canvasDesigns.id, design.id));
          reverted = true;
        }
      }
      await tx
        .update(items)
        .set({ status: reverted ? "undone" : "kept" })
        .where(eq(items.id, item.id));
    }
    await tx
      .update(applications)
      .set({ status: "undone", undoneAt: new Date() })
      .where(eq(applications.id, applicationId));
    return true;
  });
}
