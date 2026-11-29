import {
  canvasDocumentSchema,
  createBaseDocument,
  imageKeySchema,
  imageKeys,
  migrateDocument,
  type CanvasDocument,
} from "@ipig/canvas/schema";
import { and, count, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./index.ts";
import {
  attempts,
  canvasDesigns,
  designVersions,
  qcResults,
  reviewDecisions,
  variants,
} from "./schema.ts";

export const canvasProvenanceSchema = z.strictObject({
  provider: z.enum(["openai", "codex"]),
  model: z.string().trim().min(1).max(200).optional(),
  estimatedCostUsd: z.number().nonnegative().optional(),
  attempts: z.number().int().positive().optional(),
  qc: z
    .strictObject({
      status: z.enum(["passed", "failed"]),
      score: z.number().int().min(0).max(100).optional(),
    })
    .optional(),
});

export type CanvasProvenance = z.infer<typeof canvasProvenanceSchema>;

type CanvasSource = {
  key: string;
  variantId?: string;
  attemptId?: string;
  provenance?: CanvasProvenance;
};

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

export async function getCanvasDesign(db: Database, id: string) {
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
    .where(eq(canvasDesigns.id, id));
  return row && { ...row.design, document: migrateDocument(row.document) };
}

export async function getCanvasProvenance(db: Database, attemptId: string) {
  const [attempt] = await db
    .select({
      variantId: attempts.variantId,
      provider: attempts.provider,
      model: attempts.model,
      estimatedCostUsd: attempts.estimatedCostUsd,
      selected: variants.selectedAttemptId,
      qc: { status: qcResults.status, score: qcResults.score },
    })
    .from(attempts)
    .innerJoin(variants, eq(variants.id, attempts.variantId))
    .leftJoin(qcResults, eq(qcResults.attemptId, attempts.id))
    .where(eq(attempts.id, attemptId));
  if (!attempt) return;

  const [totals, decisions] = await Promise.all([
    db.select({ value: count() }).from(attempts).where(eq(attempts.variantId, attempt.variantId)),
    db
      .select({ action: reviewDecisions.action })
      .from(reviewDecisions)
      .where(
        and(
          eq(reviewDecisions.variantId, attempt.variantId),
          or(
            eq(reviewDecisions.attemptId, attemptId),
            attempt.selected === attemptId ? isNull(reviewDecisions.attemptId) : undefined,
          ),
        ),
      )
      .orderBy(desc(reviewDecisions.createdAt), desc(reviewDecisions.id))
      .limit(1),
  ]);
  const provenance = canvasProvenanceSchema.parse({
    provider: attempt.provider,
    model: attempt.model,
    estimatedCostUsd: Number(attempt.estimatedCostUsd),
    attempts: totals[0].value,
    qc: attempt.qc
      ? { status: attempt.qc.status, score: attempt.qc.score ?? undefined }
      : undefined,
  });
  const decision = decisions[0]?.action;
  const approval =
    decision === "approve" ? "approved" : decision === "reject" ? "rejected" : "pending";
  return { provenance, approval } as const;
}

export async function listCanvasVersions(db: Database, designId: string, currentVersion: number) {
  return db
    .select({
      number: designVersions.number,
      name: designVersions.name,
      updatedAt: designVersions.updatedAt,
    })
    .from(designVersions)
    .where(and(eq(designVersions.designId, designId), lt(designVersions.number, currentVersion)))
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
    if (
      document.baseImage.key !== design.sourceKey ||
      imageKeys(document).some((key) => !key.startsWith(brandPrefix))
    ) {
      return { status: "invalid" } as const;
    }

    let nextDocument: CanvasDocument = document;
    if (input.action === "revert") nextDocument = migrateDocument(design.baseDocument);
    if (input.action === "restore") {
      if (input.version >= design.currentVersion) return { status: "invalid" } as const;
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
    const version = design.currentVersion + (input.action === "save" ? 0 : 1);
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
