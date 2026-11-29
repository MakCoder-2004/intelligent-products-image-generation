import { randomUUID } from "node:crypto";
import { composePrompt, composeQcPrompt, planVariants, providerIdSchema } from "@ipig/core";
import { and, asc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { fromDrizzle } from "pg-boss";
import { z } from "zod";
import type { Database } from "./index.ts";
import {
  batchJobPayloadSchema,
  enqueueJob,
  type BatchJobPayload,
  type createBoss,
} from "./jobs.ts";
import { listBatchEligibleProducts, listProductCategories } from "./product-queries.ts";
import { getBrand, listReferences, toBrandIdentity } from "./queries.ts";
import { listPlannerReferences, listReferenceShotRules } from "./reference-queries.ts";
import {
  attempts,
  batchEvents,
  batches,
  batchProducts,
  products,
  qcResults,
  variants,
} from "./schema.ts";

export type BatchTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Boss = ReturnType<typeof createBoss>;
type BatchQueue = "generate-variant" | "qc-variant";

export const batchSettingsSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(100),
    productIds: z
      .array(z.uuid())
      .nonempty()
      .refine((ids) => new Set(ids).size === ids.length),
    variantsPerProduct: z.coerce.number().int().min(1).max(6),
    primaryProvider: providerIdSchema,
    fallbackProvider: providerIdSchema.nullable(),
    visionProvider: providerIdSchema,
  })
  .refine(({ primaryProvider, fallbackProvider }) => primaryProvider !== fallbackProvider, {
    path: ["fallbackProvider"],
  });
type BatchSettings = z.output<typeof batchSettingsSchema>;

export async function getBatchPlanning(
  db: Database,
  brandId: string,
  count: number,
  selected?: string[],
) {
  const brand = await getBrand(db, brandId);
  if (!brand || brand.archivedAt) return;
  const eligible = await listBatchEligibleProducts(db, brandId);
  const selectedIds = selected && new Set(selected);
  const candidates = selectedIds ? eligible.filter(({ id }) => selectedIds.has(id)) : eligible;
  const references = await listPlannerReferences(db, brandId);
  const referenceRows = await listReferences(db, brandId);
  const library = new Map(referenceRows.map((reference) => [reference.id, reference]));
  const rules = await listReferenceShotRules(db);
  const identity = toBrandIdentity(brand);
  return {
    identity,
    referenceCount: references.length,
    library,
    plans: candidates.map((product) => ({
      product,
      plan: planVariants({
        product: product.observation,
        references,
        brand: identity,
        categoryRule: rules.find(({ category }) => category === product.confirmedCategory) ?? {
          category: product.confirmedCategory,
          shots: [],
        },
        variantCount: count,
      }),
    })),
  };
}

export function enqueueBatchJob(
  tx: BatchTransaction,
  boss: Boss,
  queue: BatchQueue,
  payload: BatchJobPayload,
  id: string,
) {
  return enqueueJob(boss, queue, payload, {
    ...batchJobOptions(payload, id),
    db: fromDrizzle(tx, sql),
  });
}

function batchJobOptions(payload: BatchJobPayload, id: string) {
  return {
    id,
    singletonKey: payload.variantId,
    group: { id: payload.batchId },
  };
}

export async function startPlannedBatch(
  db: Database,
  boss: Boss,
  brandId: string,
  batchId: string,
  settings: BatchSettings,
) {
  return db.transaction(async (tx) => {
    const existing = await getBrandBatch(tx, brandId, batchId);
    if (existing) return { id: existing.id };
    const planning = await getBatchPlanning(
      tx,
      brandId,
      settings.variantsPerProduct,
      settings.productIds,
    );
    if (!planning || planning.plans.length !== settings.productIds.length) {
      return { error: "ineligible" as const };
    }
    const plannedVariants = planning.plans.flatMap(({ product, plan }) =>
      plan.variants.map((variant, index) => {
        const reference = planning.library.get(variant.reference.id);
        if (!reference) throw new Error("A planned reference no longer exists");
        const id = randomUUID();
        // The adapter adds its own transport instructions, including Codex imagegen.
        const promptSnapshot = composePrompt({
          product: product.observation,
          variant,
          brand: planning.identity,
          provider: "openai",
        });
        return {
          id,
          batchId,
          productId: product.id,
          referenceId: reference.id,
          position: index + 1,
          promptSnapshot,
          plannerReasons: variant.reasons,
          generationJobId: id,
          generationInput: {
            productImageKey: product.image.key,
            referenceImageKey: reference.image.key,
            qcPrompt: composeQcPrompt({ product: product.observation, promptSnapshot }),
          },
        };
      }),
    );
    if (!plannedVariants.length) return { error: "noMatches" as const };

    const [batch] = await tx
      .insert(batches)
      .values({
        id: batchId,
        brandId,
        name: settings.name,
        variantsPerProduct: settings.variantsPerProduct,
        primaryProvider: settings.primaryProvider,
        fallbackProvider: settings.fallbackProvider,
        visionProvider: settings.visionProvider,
        routerState: { batchProvider: settings.primaryProvider },
      })
      .onConflictDoNothing({ target: batches.id })
      .returning({ id: batches.id });
    if (!batch) {
      const previous = await getBrandBatch(tx, brandId, batchId);
      return previous ? { id: previous.id } : { error: "ineligible" as const };
    }
    await tx.insert(batchProducts).values(
      settings.productIds.map((productId) => ({
        batchId,
        brandId,
        productId,
      })),
    );
    // Keep statement sizes bounded for catalog-wide batches.
    const connection = fromDrizzle(tx, sql);
    for (let index = 0; index < plannedVariants.length; index += 500) {
      const chunk = plannedVariants.slice(index, index + 500);
      await tx.insert(variants).values(chunk);
      const queued = await boss.insert(
        "generate-variant",
        chunk.map(({ id }) => {
          const data = batchJobPayloadSchema.parse({ source: "batch", batchId, variantId: id });
          return { ...batchJobOptions(data, id), data };
        }),
        { db: connection, returnId: true },
      );
      if (queued?.length !== chunk.length) throw new Error("Some variants could not be enqueued");
    }
    return batch;
  });
}

export async function getBrandBatch(db: Database, brandId: string, id: string) {
  const [batch] = await db
    .select()
    .from(batches)
    .where(and(eq(batches.id, id), eq(batches.brandId, brandId)));
  return batch;
}

export async function getBatchDetails(db: Database, brandId: string, id: string) {
  const batch = await getBrandBatch(db, brandId, id);
  if (!batch) return;
  const rows = await db
    .select({
      ...getTableColumns(variants),
      sku: products.sku,
    })
    .from(variants)
    .innerJoin(products, and(eq(products.id, variants.productId), eq(products.brandId, brandId)))
    .where(eq(variants.batchId, id))
    .orderBy(asc(products.sku), asc(variants.position));
  const history = rows.length
    ? await db
        .select({ attempt: attempts, qc: qcResults })
        .from(attempts)
        .leftJoin(qcResults, eq(qcResults.attemptId, attempts.id))
        .where(
          inArray(
            attempts.variantId,
            rows.map((variant) => variant.id),
          ),
        )
        .orderBy(asc(attempts.number), asc(attempts.createdAt))
    : [];
  const events = await db
    .select()
    .from(batchEvents)
    .where(eq(batchEvents.batchId, id))
    .orderBy(asc(batchEvents.at));
  const categoryNames = new Map(
    (await listProductCategories(db)).map(({ slug, nameAr }) => [slug, nameAr]),
  );
  const byVariant = new Map<string, typeof history>();
  for (const entry of history) {
    const items = byVariant.get(entry.attempt.variantId) ?? [];
    items.push(entry);
    byVariant.set(entry.attempt.variantId, items);
  }
  return {
    batch,
    events,
    variants: rows.map((variant) => {
      const match = variant.plannerReasons.find((reason) => reason.code === "category_match");
      return {
        ...variant,
        categoryName: match && categoryNames.get(match.values.category),
        history: byVariant.get(variant.id) ?? [],
      };
    }),
  };
}
