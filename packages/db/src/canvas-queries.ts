import {
  canvasDocumentSchema,
  createBaseDocument,
  imageKeySchema,
  formatImageKeys,
  migrateDocument,
  type CanvasDocument,
} from "@ipig/canvas/schema";
import { canvasEditStatusSchema, canvasProvenanceSchema, storedCanvasEditSchema, type CanvasEditStatus, type CanvasProvenance, type StoredCanvasEdit } from "@ipig/canvas/ai-edit";
import { availableFormats, canvasSnapshot } from "@ipig/canvas/formats";
import { qcResultSchema, type ExportDesign, type QcResult } from "@ipig/core";
import { and, count, desc, eq, max, ne, sql } from "drizzle-orm";
import { fromDrizzle } from "pg-boss";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Database } from "./index.ts";
import { enqueueJob, type createBoss } from "./jobs.ts";
import { latestAttemptDecision, reviewState } from "./review-queries.ts";
import {
  attempts,
  brands,
  canvasDesigns,
  canvasEditJobs,
  designVersions,
  products,
  qcResults,
  variants,
} from "./schema.ts";

export { canvasProvenanceSchema, type CanvasProvenance };

type CanvasSource = {
  key: string;
  variantId?: string;
  attemptId?: string;
  provenance?: CanvasProvenance;
};

// Use the brand row even before a design exists or is linked to a generation attempt.
// Canvas writers can share the lock. Export validation holds the conflicting lock through signing.
export async function lockCanvasBrand(db: Database, brandId: string, mode: "share" | "no key update" = "share") {
  if (!z.uuid().safeParse(brandId).success) return;
  await db.select({ id: brands.id }).from(brands).where(eq(brands.id, brandId)).for(mode);
}

async function lockCanvasDesignBrand(db: Database, designId: string) {
  const [design] = await db.select({ sourceKey: canvasDesigns.sourceKey }).from(canvasDesigns)
    .where(eq(canvasDesigns.id, designId));
  if (!design) return false;
  await lockCanvasBrand(db, design.sourceKey.split("/")[0]);
  return true;
}

export async function findCanvasAttempt(db: Database, source: CanvasSource) {
  const [attempt] = await db
    .select({ id: attempts.id, variantId: attempts.variantId })
    .from(attempts)
    .innerJoin(variants, eq(attempts.variantId, variants.id))
    .where(
      and(
        sql`${attempts.output}->>'key' = ${source.key}`,
        source.variantId ? eq(attempts.variantId, source.variantId) : undefined,
        source.attemptId ? eq(attempts.id, source.attemptId) : undefined,
      ),
    )
    .orderBy(
      desc(sql`${variants.selectedAttemptId} is not distinct from ${attempts.id}`),
      desc(attempts.createdAt),
      desc(attempts.id),
    )
    .limit(1);
  return attempt;
}

export async function openCanvasDesign(
  db: Database,
  source: {
    key: string;
    attempt?: Awaited<ReturnType<typeof findCanvasAttempt>>;
    provenance?: CanvasProvenance;
  },
) {
  const key = imageKeySchema.parse(source.key);
  const baseDocument = createBaseDocument(key);
  const provenance = source.provenance && canvasProvenanceSchema.parse(source.provenance);

  return db.transaction(async (tx) => {
    await lockCanvasBrand(tx, key.split("/")[0]);
    const [created] = await tx
      .insert(canvasDesigns)
      .values({
        sourceKey: key,
        baseDocument,
        provenance,
        variantId: source.attempt?.variantId,
        attemptId: source.attempt?.id,
      })
      .onConflictDoNothing({ target: canvasDesigns.sourceKey })
      .returning({ id: canvasDesigns.id });
    if (created) {
      await tx
        .insert(designVersions)
        .values({ designId: created.id, number: 1, document: baseDocument });
      return created.id;
    }
    const [existing] = await tx
      .select()
      .from(canvasDesigns)
      .where(eq(canvasDesigns.sourceKey, key))
      .for("update");
    if (!existing.attemptId && source.attempt) {
      await tx
        .update(canvasDesigns)
        .set({ variantId: source.attempt.variantId, attemptId: source.attempt.id })
        .where(eq(canvasDesigns.id, existing.id));
    } else if (!existing.provenance && provenance) {
      await tx.update(canvasDesigns).set({ provenance }).where(eq(canvasDesigns.id, existing.id));
    }
    return existing.id;
  });
}

export async function getCanvasDesign(db: Database, id: string, revision?: string) {
  const [row] = await db
    .select({ design: canvasDesigns, document: designVersions.document })
    .from(canvasDesigns)
    .innerJoin(
      designVersions,
      and(
        eq(designVersions.designId, canvasDesigns.id),
        eq(designVersions.number, canvasDesigns.currentVersion),
      ),
    )
    .where(and(eq(canvasDesigns.id, id), revision ? eq(canvasDesigns.revision, revision) : undefined));
  return row && { ...row.design, document: migrateDocument(row.document) };
}

export function canvasExportDesign(design: Pick<
  NonNullable<Awaited<ReturnType<typeof getCanvasDesign>>>, "id" | "revision" | "baseDocument" | "document"
>): ExportDesign {
  const original = canvasSnapshot(migrateDocument(design.baseDocument));
  return {
    id: design.id,
    revision: design.revision,
    editedFormats: availableFormats(design.document)
      .filter((snapshot) => !isDeepStrictEqual(snapshot, original))
      .map(({ size }) => size),
  };
}

export async function getCanvasProvenance(db: Database, attemptId: string) {
  const decision = latestAttemptDecision(db, variants.id, variants.selectedAttemptId).as("current_decision");
  const [attempt] = await db
    .select({
      variantId: attempts.variantId,
      provider: attempts.provider,
      model: attempts.model,
      productTitle: { sku: products.sku, nameAr: products.nameAr, nameEn: products.nameEn },
      estimatedCostUsd: attempts.estimatedCostUsd,
      action: decision.action,
      qc: { status: qcResults.status, score: qcResults.score },
    })
    .from(attempts)
    .innerJoin(variants, eq(variants.id, attempts.variantId))
    .leftJoin(products, eq(products.id, variants.productId))
    .leftJoin(qcResults, eq(qcResults.attemptId, attempts.id))
    .leftJoinLateral(decision, eq(variants.selectedAttemptId, attempts.id))
    .where(eq(attempts.id, attemptId));
  if (!attempt) return;

  const totals = await db
    .select({ value: count() })
    .from(attempts)
    .where(eq(attempts.variantId, attempt.variantId));
  const provenance = canvasProvenanceSchema.parse({
    provider: attempt.provider,
    model: attempt.model,
    estimatedCostUsd: Number(attempt.estimatedCostUsd),
    attempts: totals[0].value,
    qc: attempt.qc
      ? { status: attempt.qc.status, score: attempt.qc.score ?? undefined }
      : undefined,
  });
  return {
    provenance,
    approval: reviewState(attempt.action),
    productTitle: attempt.productTitle ?? undefined,
  };
}

export async function listCanvasVersions(db: Database, designId: string, currentVersion: number) {
  return db
    .select({
      number: designVersions.number,
      name: designVersions.name,
      updatedAt: designVersions.updatedAt,
      provenance: canvasEditJobs.provenance,
    })
    .from(designVersions)
    .leftJoin(canvasEditJobs, and(
      eq(canvasEditJobs.designId, designVersions.designId),
      eq(canvasEditJobs.outputKey, sql`${designVersions.document}->'baseImage'->>'key'`),
    ))
    .where(and(eq(designVersions.designId, designId), ne(designVersions.number, currentVersion)))
    .orderBy(desc(designVersions.number));
}

const versionSchema = z.number().int().positive().max(2147483647);
const revision = { revision: z.uuid(), expectedRevision: z.uuid() };
export const canvasMutationSchema = z.discriminatedUnion("action", [
  z.strictObject({
    ...revision,
    action: z.literal("save"),
    document: canvasDocumentSchema,
    pendingRevision: z.uuid().optional(),
  }),
  z.strictObject({
    ...revision,
    action: z.literal("name"),
    document: canvasDocumentSchema,
    name: z.string().trim().min(1).max(100),
  }),
  z.strictObject({
    ...revision,
    action: z.literal("restore"),
    document: canvasDocumentSchema,
    version: versionSchema,
  }),
  z.strictObject({ ...revision, action: z.literal("revert"), document: canvasDocumentSchema }),
]);

export type CanvasMutation = z.infer<typeof canvasMutationSchema>;

export function updateCanvasDesign(db: Database, designId: string, input: CanvasMutation) {
  return db.transaction(async (tx) => {
    if (!await lockCanvasDesignBrand(tx, designId)) return { status: "missing" } as const;
    const [design] = await tx
      .select()
      .from(canvasDesigns)
      .where(eq(canvasDesigns.id, designId))
      .for("update");
    if (!design) return { status: "missing" } as const;
    if (design.revision === input.revision) {
      const [current] = await tx
        .select({ document: designVersions.document })
        .from(designVersions)
        .where(
          and(
            eq(designVersions.designId, designId),
            eq(designVersions.number, design.currentVersion),
          ),
        );
      return {
        status: "ok",
        version: design.currentVersion,
        revision: design.revision,
        document: migrateDocument(current.document),
      } as const;
    }

    const allowedPending = input.action === "save" && input.pendingRevision === design.revision;
    if (design.revision !== input.expectedRevision && !allowedPending)
      return { status: "conflict" } as const;

    const { document } = input;
    const brandPrefix = design.sourceKey.split("/")[0] + "/";
    if (formatImageKeys(document).some((key) => !key.startsWith(brandPrefix))) {
      return { status: "invalid" } as const;
    }
    for (const snapshot of availableFormats(document)) {
      const key = snapshot.baseImage.key;
      if (key !== design.sourceKey && !(await hasCanvasEditImage(tx, designId, key))) {
        return { status: "invalid" } as const;
      }
    }

    let nextDocument: CanvasDocument = document;
    if (input.action === "revert") nextDocument = migrateDocument(design.baseDocument);
    if (input.action === "restore") {
      if (input.version === design.currentVersion) return { status: "invalid" } as const;
      const [target] = await tx
        .select({ document: designVersions.document })
        .from(designVersions)
        .where(
          and(eq(designVersions.designId, designId), eq(designVersions.number, input.version)),
        );
      if (!target) return { status: "invalid" } as const;
      nextDocument = migrateDocument(target.document);
    }

    await tx
      .update(designVersions)
      .set({ document, name: input.action === "name" ? input.name : null })
      .where(
        and(
          eq(designVersions.designId, designId),
          eq(designVersions.number, design.currentVersion),
        ),
      );
    const version = input.action === "save" ? design.currentVersion : await nextCanvasVersion(tx, designId);
    if (version !== design.currentVersion) {
      await tx.insert(designVersions).values({ designId, number: version, document: nextDocument });
    }
    await tx
      .update(canvasDesigns)
      .set({ currentVersion: version, revision: input.revision })
      .where(eq(canvasDesigns.id, designId));
    return { status: "ok", version, revision: input.revision, document: nextDocument } as const;
  });
}

export async function nextCanvasVersion(db: Pick<Database, "select">, designId: string) {
  const [row] = await db.select({ version: max(designVersions.number) }).from(designVersions)
    .where(eq(designVersions.designId, designId));
  return (row.version ?? 0) + 1;
}

export async function hasCanvasEditImage(db: Pick<Database, "select">, designId: string, key: string) {
  const [row] = await db.select({ id: canvasEditJobs.id }).from(canvasEditJobs)
    .where(and(eq(canvasEditJobs.designId, designId), eq(canvasEditJobs.outputKey, key)));
  return !!row;
}

export async function getCanvasEditImages(db: Database, designId: string) {
  const images = await db.select({ key: canvasEditJobs.outputKey, provenance: canvasEditJobs.provenance })
    .from(canvasEditJobs).where(and(eq(canvasEditJobs.designId, designId), eq(canvasEditJobs.status, "completed")));
  return images.flatMap(({ key, provenance }) =>
    key && provenance ? [{ key, provenance: canvasProvenanceSchema.parse(provenance) }] : []);
}

export async function getCanvasEditStatus(db: Database, designId: string, id?: string) {
  const [job] = await db.select({
    id: canvasEditJobs.id,
    status: canvasEditJobs.status,
    error: canvasEditJobs.error,
    operation: sql`${canvasEditJobs.request}->>'operation'`,
  }).from(canvasEditJobs)
    .where(and(eq(canvasEditJobs.designId, designId), id ? eq(canvasEditJobs.id, id) : undefined))
    .orderBy(desc(canvasEditJobs.createdAt), desc(canvasEditJobs.id)).limit(1);
  return job ? canvasEditStatusSchema.parse(job) : null;
}

export function queueCanvasEdit(
  db: Database,
  boss: ReturnType<typeof createBoss>,
  input: { designId: string; id: string; revision: string; scope: string; request: StoredCanvasEdit },
  saveMask?: () => Promise<void>,
) {
  return db.transaction(async (tx) => {
    const [design] = await tx.select().from(canvasDesigns)
      .where(eq(canvasDesigns.id, input.designId)).for("update");
    if (!design?.sourceKey.startsWith(`${input.scope}/`)) return "missing";
    const existing = await getCanvasEditStatus(tx, input.designId, input.id);
    if (existing) return existing;
    if (design.revision !== input.revision) return "conflict";
    const [pending] = await tx.select({ id: canvasEditJobs.id }).from(canvasEditJobs)
      .where(and(eq(canvasEditJobs.designId, input.designId), eq(canvasEditJobs.status, "queued"))).limit(1);
    if (pending) return "conflict";

    const requested = storedCanvasEditSchema.parse(input.request);
    const [row] = await tx.select({ document: designVersions.document }).from(designVersions).where(and(
      eq(designVersions.designId, input.designId), eq(designVersions.number, design.currentVersion),
    ));
    const document = migrateDocument(row.document);
    const [claimed] = await tx.insert(canvasEditJobs).values({
      id: input.id, designId: input.designId, revision: input.revision, document, request: requested,
    }).onConflictDoNothing({ target: canvasEditJobs.id }).returning({ id: canvasEditJobs.id });
    if (!claimed) return "conflict";
    await saveMask?.();
    await enqueueJob(boss, "canvas-ai-edit", { source: "canvas", designId: input.designId }, {
      id: input.id, db: fromDrizzle(tx, sql),
    });
    return { id: input.id, status: "queued", error: null, operation: requested.operation } satisfies CanvasEditStatus;
  });
}

export async function getCanvasEditJob(db: Database, designId: string, id: string) {
  const [row] = await db.select({
    job: canvasEditJobs, sourceKey: canvasDesigns.sourceKey,
    productKey: sql<unknown>`${variants.generationInput}->>'productImageKey'`,
  }).from(canvasEditJobs)
    .innerJoin(canvasDesigns, eq(canvasEditJobs.designId, canvasDesigns.id))
    .leftJoin(variants, eq(canvasDesigns.variantId, variants.id))
    .where(and(eq(canvasEditJobs.id, id), eq(canvasEditJobs.designId, designId)));
  if (!row) return;
  const key = imageKeySchema.safeParse(row.productKey);
  return {
    ...row.job,
    sourceKey: row.sourceKey,
    productKey: key.success && key.data.split("/")[0] === row.sourceKey.split("/")[0] ? key.data : row.sourceKey,
    document: migrateDocument(row.job.document),
    request: storedCanvasEditSchema.parse(row.job.request),
  };
}

export function completeCanvasEdit(db: Database, input: {
  id: string; designId: string; document: CanvasDocument; provenance: CanvasProvenance; quality: QcResult;
}) {
  return db.transaction(async (tx) => {
    if (!await lockCanvasDesignBrand(tx, input.designId)) return;
    const [design] = await tx.select().from(canvasDesigns).where(eq(canvasDesigns.id, input.designId)).for("update");
    if (!design) return;
    const [job] = await tx.select().from(canvasEditJobs)
      .where(and(eq(canvasEditJobs.id, input.id), eq(canvasEditJobs.designId, input.designId))).for("update");
    if (job?.status !== "queued") return job?.version;
    const number = await nextCanvasVersion(tx, input.designId);
    const document = canvasDocumentSchema.parse(input.document);
    await tx.insert(designVersions).values({ designId: design.id, number, document });
    if (design.revision === job.revision) {
      await tx.update(canvasDesigns).set({ currentVersion: number, revision: job.id })
        .where(eq(canvasDesigns.id, design.id));
    }
    await tx.update(canvasEditJobs).set({
      status: "completed", outputKey: document.baseImage.key, version: number,
      provenance: canvasProvenanceSchema.parse(input.provenance), quality: qcResultSchema.parse(input.quality),
    }).where(eq(canvasEditJobs.id, input.id));
    return number;
  });
}

export async function failCanvasEdit(db: Database, id: string, designId: string, error: CanvasEditStatus["error"]) {
  await db.update(canvasEditJobs).set({ status: "failed", error })
    .where(and(eq(canvasEditJobs.id, id), eq(canvasEditJobs.designId, designId), eq(canvasEditJobs.status, "queued")));
}
