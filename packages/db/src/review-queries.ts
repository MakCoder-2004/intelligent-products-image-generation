import { composePrompt, composeQcPrompt, planVariants, qcResultSchema, type ProviderId } from "@ipig/core";
import { and, asc, desc, eq, inArray, isNotNull, or, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { enqueueBatchJob, type BatchTransaction } from "./batch-queries.ts";
import type { Database } from "./index.ts";
import type { createBoss } from "./jobs.ts";
import { listBatchEligibleProducts } from "./product-queries.ts";
import { getBrand, getReference, toBrandIdentity } from "./queries.ts";
import { listPlannerReferences, listReferenceShotRules } from "./reference-queries.ts";
import type { ReviewDecision, ReviewState } from "./review-input.ts";
import { attempts, batches, categories, products, qcResults, references, reviewDecisions, variants } from "./schema.ts";

const reviewable = ["review", "completed"] as const;
type Variant = typeof variants.$inferSelect;
type ReviewVariant = Pick<Variant, "productId" | "referenceId" | "generationInput">;

export function latestAttemptDecision(db: Database, variantId: SQLWrapper, attemptId: SQLWrapper) {
  // Legacy decisions without an attempt cannot approve any output.
  return db
    .select({
      id: reviewDecisions.id,
      action: reviewDecisions.action,
      reason: reviewDecisions.reason,
      createdAt: reviewDecisions.createdAt,
    })
    .from(reviewDecisions)
    .where(and(eq(reviewDecisions.variantId, variantId), eq(reviewDecisions.attemptId, attemptId)))
    .orderBy(...decisionOrder)
    .limit(1);
}

const decisionOrder = [desc(reviewDecisions.createdAt), desc(reviewDecisions.id)] as const;

export function reviewState(action?: typeof reviewDecisions.$inferSelect.action | null): ReviewState {
  if (action === "approve") return "approved";
  if (action === "reject") return "rejected";
  return "pending";
}

async function reviewPlanning(db: Database, brandId: string) {
  const brand = await getBrand(db, brandId);
  if (!brand || brand.archivedAt) return;
  const references = await listPlannerReferences(db, brandId);
  if (!references.length) return;
  const products = new Map((await listBatchEligibleProducts(db, brandId)).map((product) => [product.id, product]));
  const rules = new Map((await listReferenceShotRules(db)).map((rule) => [rule.category, rule]));
  const identity = toBrandIdentity(brand);
  return (variant: ReviewVariant) => {
    const product = products.get(variant.productId);
    const categoryRule = product && rules.get(product.confirmedCategory);
    if (!product || !categoryRule || !variant.generationInput) return;
    const used = new Set([variant.referenceId, ...(variant.generationInput.usedReferenceIds ?? [])]);
    const [plan] = planVariants({
      product: product.observation,
      references: references.filter(({ id }) => !used.has(id)),
      brand: identity,
      categoryRule,
      variantCount: 1,
    }).variants;
    if (plan) return { plan, product: product.observation, brand: identity };
  };
}

function quality(qc: typeof qcResults.$inferSelect | null) {
  if (!qc) return null;
  const parsed = qcResultSchema.safeParse(qc.details);
  return {
    status: qc.status,
    score: qc.score ?? undefined,
    reasons: parsed.success ? parsed.data.reasons : [],
  };
}

export type ReviewFilters = {
  batch?: string;
  category?: string;
  provider?: ProviderId;
  qc?: "passed" | "flagged";
  decision: ReviewState | "all";
};

export async function getReviewQueue(db: Database, brandId: string, filters: ReviewFilters) {
  const regeneration = alias(reviewDecisions, "regeneration_decision");
  const regenerating = and(
    inArray(variants.status, ["queued", "running"]),
    inArray(batches.status, ["queued", "running"]),
    isNotNull(regeneration.id),
  )!;
  // Filter in-flight regenerations by the original image even after its replacement enters QC.
  const reviewAttemptId = sql<string>`coalesce(${regeneration.attemptId}, ${variants.selectedAttemptId})`;
  const current = latestAttemptDecision(db, variants.id, reviewAttemptId).as("current_decision");
  const rows = await db
    .select({
      id: variants.id,
      batchId: batches.id,
      productId: variants.productId,
      referenceId: variants.referenceId,
      generationInput: variants.generationInput,
      position: variants.position,
      sku: products.sku,
      category: categories.nameAr,
      source: products.image,
      reference: references.image,
      referenceName: references.fileName,
      output: attempts.output,
      attemptId: attempts.id,
      qc: qcResults,
      action: current.action,
      batchStatus: batches.status,
      regenerating: sql<boolean>`${regenerating}`,
    })
    .from(variants)
    .innerJoin(batches, eq(batches.id, variants.batchId))
    .innerJoin(products, and(eq(products.id, variants.productId), eq(products.brandId, brandId)))
    .innerJoin(references, and(eq(references.id, variants.referenceId), eq(references.brandId, brandId)))
    .leftJoin(regeneration, and(
      inArray(variants.status, ["queued", "running"]),
      eq(regeneration.variantId, variants.id),
      eq(regeneration.id, sql`(${variants.generationInput}->'regeneration'->'request'->>'requestId')::uuid`),
    ))
    .innerJoin(attempts, eq(attempts.id, reviewAttemptId))
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .leftJoin(qcResults, eq(qcResults.attemptId, attempts.id))
    .leftJoinLateral(current, sql`true`)
    .where(and(
      eq(batches.brandId, brandId),
      or(inArray(variants.status, reviewable), regenerating),
      isNotNull(attempts.output),
      filters.batch ? eq(batches.id, filters.batch) : undefined,
      filters.category ? eq(categories.id, filters.category) : undefined,
      filters.provider ? eq(attempts.provider, filters.provider) : undefined,
      filters.qc ? eq(qcResults.status, filters.qc === "passed" ? "passed" : "failed") : undefined,
    ))
    .orderBy(asc(products.sku), asc(variants.position), asc(variants.id));
  const counts = { all: 0, pending: 0, approved: 0, rejected: 0 };
  let active = false;
  const visible = rows.flatMap(({ action, regenerating, ...row }) => {
    const state = reviewState(action);
    const matches = filters.decision === "all" || filters.decision === state;
    if (regenerating) {
      active ||= matches;
      return [];
    }
    counts.all++;
    counts[state]++;
    return matches ? [{ ...row, action }] : [];
  });
  if (!visible.length) return { counts, items: [], active };

  const ids = visible.map(({ id }) => id);
  const history = await db
    .select({
      id: attempts.id,
      variantId: attempts.variantId,
      provider: attempts.provider,
      model: attempts.model,
      estimatedCostUsd: attempts.estimatedCostUsd,
      error: attempts.errorCode,
      qc: qcResults,
    })
    .from(attempts)
    .leftJoin(qcResults, eq(qcResults.attemptId, attempts.id))
    .where(inArray(attempts.variantId, ids))
    .orderBy(desc(attempts.number), desc(attempts.createdAt), desc(attempts.id));
  const decisions = await db
    .select({
      attemptId: reviewDecisions.attemptId,
      id: reviewDecisions.id,
      action: reviewDecisions.action,
      reason: reviewDecisions.reason,
      note: reviewDecisions.note,
    })
    .from(reviewDecisions)
    .where(and(inArray(reviewDecisions.variantId, ids), isNotNull(reviewDecisions.attemptId)))
    .orderBy(...decisionOrder);
  const decisionsByAttempt = new Map<string, typeof decisions>();
  for (const decision of decisions) {
    if (!decision.attemptId) continue;
    const entries = decisionsByAttempt.get(decision.attemptId) ?? [];
    entries.push(decision);
    decisionsByAttempt.set(decision.attemptId, entries);
  }
  const historyByVariant = new Map<string, Omit<(typeof history)[number], "variantId">[]>();
  for (const { variantId, ...attempt } of history) {
    const entries = historyByVariant.get(variantId) ?? [];
    entries.push(attempt);
    historyByVariant.set(variantId, entries);
  }
  const planAlternate = visible.some(({ generationInput }) => generationInput)
    ? await reviewPlanning(db, brandId)
    : undefined;
  return {
    counts,
    active,
    items: visible.flatMap(({ generationInput, productId, referenceId, action, qc, ...row }) => {
      if (!row.output) return [];
      const entries = historyByVariant.get(row.id) ?? [];
      const selected = entries.find(({ id }) => id === row.attemptId);
      if (!selected) return [];
      const currentQuality = quality(qc);
      return [{
        ...row,
        output: row.output,
        state: reviewState(action),
        qc: currentQuality,
        canRegenerate: !!generationInput && row.batchStatus !== "paused" && row.batchStatus !== "canceled",
        differentReference: !!planAlternate?.({ productId, referenceId, generationInput }),
        refusal: generationInput?.regeneration?.refusal,
        provenance: {
          provider: selected.provider,
          model: selected.model,
          estimatedCostUsd: Number(selected.estimatedCostUsd),
          attempts: entries.length,
          qc: currentQuality ?? undefined,
        },
        history: entries.map(({ qc, ...attempt }) => ({
          ...attempt,
          qc: quality(qc),
          decisions: decisionsByAttempt.get(attempt.id) ?? [],
        })),
      }];
    }),
  };
}

async function alternateReference(
  tx: BatchTransaction, brandId: string, variant: Variant, variantsPerProduct: number,
) {
  const alternate = (await reviewPlanning(tx, brandId))?.(variant);
  if (!alternate) return;
  const { plan, brand, product } = alternate;
  const reference = await getReference(tx, plan.reference.id);
  if (!reference || reference.brandId !== brandId || reference.archivedAt) return;
  const promptSnapshot = composePrompt({
    variant: plan, product, brand, provider: "openai",
    batchColorPosition: variantsPerProduct > 1 ? variant.position : undefined,
  });
  return {
    id: reference.id,
    imageKey: reference.image.key,
    promptSnapshot,
    qcPrompt: composeQcPrompt({ product, promptSnapshot }),
    plannerReasons: plan.reasons,
  };
}

export function saveReviewDecision(
  db: Database,
  getBoss: () => Promise<ReturnType<typeof createBoss>>,
  brandId: string,
  input: ReviewDecision,
) {
  return db.transaction(async (tx) => {
    // Match the worker's lock order for decisions, queue updates and batch counters.
    const [batch] = await tx
      .select({ id: batches.id, status: batches.status, variantsPerProduct: batches.variantsPerProduct })
      .from(batches)
      .innerJoin(variants, eq(variants.batchId, batches.id))
      .where(and(eq(batches.brandId, brandId), eq(variants.id, input.variantId)))
      .for("update", { of: batches });
    if (!batch) return "stale" as const;
    const [variant] = await tx.select().from(variants).where(eq(variants.id, input.variantId));
    if (!variant) return "stale" as const;
    const [selected] = await tx.select().from(attempts).where(and(
      eq(attempts.id, input.attemptId),
      eq(attempts.variantId, variant.id),
      isNotNull(attempts.output),
    ));
    if (!selected) return "stale" as const;
    const reason = input.action === "reject" ? input.reason : input.action === "regenerate" ? input.option : null;
    const note = input.action === "reject" ? input.note ?? null : null;
    const [saved] = await tx.select().from(reviewDecisions)
      .where(eq(reviewDecisions.id, input.requestId));
    if (saved) {
      return saved.variantId === variant.id && saved.attemptId === selected.id &&
        saved.action === input.action && saved.reason === reason && saved.note === note
        ? "saved" as const
        : "stale" as const;
    }
    if (variant.selectedAttemptId !== selected.id || !reviewable.some((status) => status === variant.status)) {
      return "stale" as const;
    }

    if (input.action === "regenerate") {
      if (!variant.generationInput || batch.status === "paused" || batch.status === "canceled") {
        return "regenerationUnavailable" as const;
      }
      const reference = input.option === "different_reference"
        ? await alternateReference(tx, brandId, variant, batch.variantsPerProduct)
        : undefined;
      if (input.option === "different_reference" && !reference) return "noDifferentReference" as const;
      const provider = input.option === "different_provider"
        ? (selected.provider === "openai" ? "codex" : "openai")
        : undefined;
      const [latestAttempt] = await tx.select({ number: attempts.number }).from(attempts)
        .where(and(eq(attempts.variantId, variant.id), isNotNull(attempts.number)))
        .orderBy(desc(attempts.number))
        .limit(1);
      const request = { option: input.option, requestId: input.requestId };
      await tx.update(variants).set({
        status: "queued",
        generationJobId: input.requestId,
        generationInput: {
          ...variant.generationInput,
          qcJobId: undefined,
          regeneration: { request, afterAttemptNumber: latestAttempt?.number ?? 0, provider, reference },
        },
      }).where(eq(variants.id, variant.id));
      await tx.update(batches).set({ status: "running" }).where(eq(batches.id, batch.id));
      await enqueueBatchJob(tx, await getBoss(), "generate-variant", {
        source: "batch",
        batchId: batch.id,
        variantId: variant.id,
        regeneration: request,
      }, input.requestId);
    }
    await tx.insert(reviewDecisions).values({
      id: input.requestId,
      variantId: variant.id,
      attemptId: selected.id,
      action: input.action,
      reason,
      note,
      createdAt: sql`clock_timestamp()`,
    });
    return "saved" as const;
  });
}
