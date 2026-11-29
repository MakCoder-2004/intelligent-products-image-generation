import { styleRecipeSchema } from "@ipig/core";
import { asc, eq, getTableColumns, sql } from "drizzle-orm";
import type { Database } from "./index.ts";
import {
  attempts,
  batches,
  batchProducts,
  brands,
  categories,
  categoryShotRules,
  products,
  providerSettings,
  qcResults,
  references,
  reviewDecisions,
  spendLedger,
  styleRecipes,
  variants,
} from "./schema.ts";

export async function createBrand(db: Database, brand: typeof brands.$inferInsert) {
  const [row] = await db.insert(brands).values(brand).returning();
  return row;
}

export async function getBrand(db: Database, id: string) {
  const rows = await db.select().from(brands).where(eq(brands.id, id)).limit(1);
  return rows.at(0);
}

export function listBrands(db: Database) {
  return db.select().from(brands).orderBy(asc(brands.name), asc(brands.id));
}

type CategorySeed = Pick<typeof categories.$inferInsert, "slug" | "nameAr" | "nameEn">;

export async function seedCategories(db: Database, seeds: readonly CategorySeed[]) {
  if (seeds.length === 0) return [];

  return db
    .insert(categories)
    .values([...seeds])
    .onConflictDoUpdate({
      target: categories.slug,
      set: { nameAr: sql`excluded.name_ar`, nameEn: sql`excluded.name_en` },
    })
    .returning();
}

export function listCategories(db: Database) {
  return db.select().from(categories).orderBy(asc(categories.slug));
}

export async function createCategoryShotRule(
  db: Database,
  rule: typeof categoryShotRules.$inferInsert,
) {
  const [row] = await db.insert(categoryShotRules).values(rule).returning();
  return row;
}

export function listCategoryShotRules(db: Database, categoryId: string) {
  return db
    .select()
    .from(categoryShotRules)
    .where(eq(categoryShotRules.categoryId, categoryId))
    .orderBy(asc(categoryShotRules.shotType));
}

export async function createReference(db: Database, reference: typeof references.$inferInsert) {
  const [row] = await db.insert(references).values(reference).returning();
  return row;
}

export async function getReference(db: Database, id: string) {
  const rows = await db.select().from(references).where(eq(references.id, id)).limit(1);
  return rows.at(0);
}

export function listReferences(db: Database, brandId: string) {
  return db
    .select()
    .from(references)
    .where(eq(references.brandId, brandId))
    .orderBy(asc(references.createdAt), asc(references.id));
}

export async function saveStyleRecipe(db: Database, referenceId: string, input: unknown) {
  const recipe = styleRecipeSchema.parse(input);
  const [row] = await db
    .insert(styleRecipes)
    .values({ referenceId, recipe })
    .onConflictDoUpdate({
      target: styleRecipes.referenceId,
      set: { recipe },
    })
    .returning();
  return row;
}

export async function getStyleRecipe(db: Database, referenceId: string) {
  const rows = await db
    .select()
    .from(styleRecipes)
    .where(eq(styleRecipes.referenceId, referenceId))
    .limit(1);
  return rows.at(0);
}

export async function createProduct(db: Database, product: typeof products.$inferInsert) {
  const [row] = await db.insert(products).values(product).returning();
  return row;
}

export async function getProduct(db: Database, id: string) {
  const rows = await db.select().from(products).where(eq(products.id, id)).limit(1);
  return rows.at(0);
}

export function listProducts(db: Database, brandId: string) {
  return db.select().from(products).where(eq(products.brandId, brandId)).orderBy(asc(products.sku));
}

export function createBatch(
  db: Database,
  batch: typeof batches.$inferInsert,
  productIds: readonly string[],
) {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(batches).values(batch).returning();
    if (productIds.length > 0) {
      await tx.insert(batchProducts).values(
        productIds.map((productId) => ({
          batchId: row.id,
          productId,
          brandId: row.brandId,
        })),
      );
    }
    return row;
  });
}

export async function getBatch(db: Database, id: string) {
  const rows = await db.select().from(batches).where(eq(batches.id, id)).limit(1);
  return rows.at(0);
}

export async function listBatchProducts(db: Database, batchId: string) {
  const rows = await db
    .select({ product: products })
    .from(batchProducts)
    .innerJoin(products, eq(products.id, batchProducts.productId))
    .where(eq(batchProducts.batchId, batchId))
    .orderBy(asc(products.sku));
  return rows.map(({ product }) => product);
}

export async function createVariant(db: Database, variant: typeof variants.$inferInsert) {
  const [row] = await db.insert(variants).values(variant).returning();
  return row;
}

export function listVariants(db: Database, batchId: string) {
  return db
    .select({ ...getTableColumns(variants), finalImage: attempts.output })
    .from(variants)
    .leftJoin(attempts, eq(variants.selectedAttemptId, attempts.id))
    .where(eq(variants.batchId, batchId))
    .orderBy(asc(variants.productId), asc(variants.position));
}

export async function createAttempt(db: Database, attempt: typeof attempts.$inferInsert) {
  const [row] = await db.insert(attempts).values(attempt).returning();
  return row;
}

export function listAttempts(db: Database, variantId: string) {
  return db
    .select()
    .from(attempts)
    .where(eq(attempts.variantId, variantId))
    .orderBy(asc(attempts.createdAt), asc(attempts.id));
}

export async function createQcResult(db: Database, result: typeof qcResults.$inferInsert) {
  const [row] = await db.insert(qcResults).values(result).returning();
  return row;
}

export async function getQcResult(db: Database, attemptId: string) {
  const rows = await db.select().from(qcResults).where(eq(qcResults.attemptId, attemptId)).limit(1);
  return rows.at(0);
}

export async function createReviewDecision(
  db: Database,
  decision: typeof reviewDecisions.$inferInsert,
) {
  const [row] = await db.insert(reviewDecisions).values(decision).returning();
  return row;
}

export function listReviewDecisions(db: Database, variantId: string) {
  return db
    .select()
    .from(reviewDecisions)
    .where(eq(reviewDecisions.variantId, variantId))
    .orderBy(asc(reviewDecisions.createdAt), asc(reviewDecisions.id));
}

export async function createSpendEntry(db: Database, entry: typeof spendLedger.$inferInsert) {
  const [row] = await db.insert(spendLedger).values(entry).returning();
  return row;
}

export async function getSpendEntry(db: Database, idempotencyKey: string) {
  const rows = await db
    .select()
    .from(spendLedger)
    .where(eq(spendLedger.idempotencyKey, idempotencyKey))
    .limit(1);
  return rows.at(0);
}

export async function getProviderSetting(
  db: Database,
  provider: typeof providerSettings.$inferSelect.provider,
) {
  const rows = await db
    .select()
    .from(providerSettings)
    .where(eq(providerSettings.provider, provider))
    .limit(1);
  return rows.at(0);
}
