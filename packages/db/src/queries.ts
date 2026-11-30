import {
  brandIdentitySchema,
  categoryShotRuleSchema,
  qcResultSchema,
  styleRecipeSchema,
  type BrandIdentity,
  type CategoryShotRule,
  type ProviderId,
} from "@ipig/core";
import { and, asc, eq, getTableColumns, inArray, isNotNull, isNull, sql } from "drizzle-orm";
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
  referenceCategories,
  references,
  reviewDecisions,
  spendLedger,
  styleRecipes,
  studioPreferences,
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

export function createCategoryWithRules(db: Database, category: CategorySeed, rules: readonly CategoryRuleInput[]) {
  return db.transaction(async (tx) => {
    const [created] = await tx.insert(categories).values(category).onConflictDoNothing({ target: categories.slug }).returning();
    if (created && rules.length) {
      await tx.insert(categoryShotRules).values(rules.map((rule) => ({ ...rule, categoryId: created.id })));
    }
    return created;
  });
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

export async function getStudioPrimaryProvider(db: Database, fallback: ProviderId = "openai") {
  const preference = await db.query.studioPreferences.findFirst({ where: eq(studioPreferences.id, "studio") });
  return preference?.primaryProvider ?? fallback;
}

export function saveStudioProviderPreferences(db: Database, primaryProvider: ProviderId, models: Record<ProviderId, { visionModel: string; imageModel: string }>) {
  return db.transaction(async (tx) => {
    await tx.insert(studioPreferences).values({ id: "studio", primaryProvider }).onConflictDoUpdate({
      target: studioPreferences.id, set: { primaryProvider, updatedAt: new Date() },
    });
    for (const key of ["codex", "openai"] as const) {
      await tx.insert(providerSettings).values({ provider: key, enabled: true, ...models[key] }).onConflictDoUpdate({
        target: providerSettings.provider, set: { ...models[key], updatedAt: new Date() },
      });
    }
  });
}

export type BrandProfile = Pick<
  typeof brands.$inferInsert,
  "name" | "palette" | "moodWords" | "doRules" | "dontRules"
>;

export function toBrandIdentity(brand: BrandProfile): BrandIdentity {
  return brandIdentitySchema.parse({
    name: brand.name,
    palette: brand.palette ?? {},
    mood: brand.moodWords,
    do: brand.doRules,
    dont: brand.dontRules,
  });
}

const activeBrand = (id: string) => and(eq(brands.id, id), isNull(brands.archivedAt));

export function listActiveBrands(db: Database) {
  return db
    .select()
    .from(brands)
    .where(isNull(brands.archivedAt))
    .orderBy(asc(brands.name), asc(brands.id));
}

export async function updateBrandProfile(db: Database, id: string, profile: BrandProfile) {
  const [row] = await db
    .update(brands)
    .set(profile)
    .where(activeBrand(id))
    .returning({ id: brands.id });
  return row;
}

export async function archiveBrand(db: Database, id: string) {
  const [row] = await db
    .update(brands)
    .set({ archivedAt: new Date() })
    .where(activeBrand(id))
    .returning({ id: brands.id });
  return row;
}

export async function saveBrandLogo(
  db: Database,
  id: string,
  logo: NonNullable<typeof brands.$inferSelect.logo>,
) {
  return db.transaction(async (tx) => {
    const [previous] = await tx
      .select({ logo: brands.logo })
      .from(brands)
      .where(activeBrand(id))
      .for("update");
    if (!previous) return undefined;
    await tx.update(brands).set({ logo }).where(eq(brands.id, id));
    return previous;
  });
}

export async function addBrandFont(
  db: Database,
  id: string,
  font: (typeof brands.$inferSelect.fonts)[number],
) {
  const [row] = await db
    .update(brands)
    .set({ fonts: sql`${brands.fonts} || ${JSON.stringify([font])}::jsonb` })
    .where(activeBrand(id))
    .returning({ id: brands.id });
  return row;
}

export async function seedDemoBrand(db: Database, brand: typeof brands.$inferInsert) {
  await db.insert(brands).values(brand).onConflictDoNothing({ target: brands.id });
}

export type CategoryRuleInput = Pick<
  typeof categoryShotRules.$inferInsert,
  "shotType" | "bodyPlacement" | "props" | "enabled"
>;

export function writeCategoryShotRules(
  db: Database,
  categoryId: string,
  rules: readonly CategoryRuleInput[],
  initialize = false,
) {
  return db.transaction(async (tx) => {
    const [category] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.id, categoryId))
      .for("update");
    if (!category) return false;
    if (initialize) {
      const [existing] = await tx
        .select({ id: categoryShotRules.id })
        .from(categoryShotRules)
        .where(eq(categoryShotRules.categoryId, categoryId))
        .limit(1);
      if (existing) return true;
    }
    await tx.delete(categoryShotRules).where(eq(categoryShotRules.categoryId, categoryId));
    if (rules.length) await tx.insert(categoryShotRules).values(rules.map((rule) => ({ ...rule, categoryId })));
    return true;
  });
}

export async function getPlannerCategoryRule(
  db: Database,
  slug: string,
): Promise<CategoryShotRule | undefined> {
  const rows = await db
    .select({ rule: categoryShotRules })
    .from(categories)
    .leftJoin(
      categoryShotRules,
      and(eq(categoryShotRules.categoryId, categories.id), eq(categoryShotRules.enabled, true)),
    )
    .where(eq(categories.slug, slug))
    .orderBy(asc(categoryShotRules.shotType));
  if (!rows.length) return undefined;
  const rules = rows.flatMap(({ rule }) => (rule ? [rule] : []));
  return categoryShotRuleSchema.parse({
    category: slug,
    shots: rules.map(({ shotType, bodyPlacement, props }) => ({
      shotType,
      allowedBodyPlacements: bodyPlacement
        ?.split(/[,،/]/)
        .map((placement) => placement.trim())
        .filter(Boolean),
      preferredProps: props,
    })),
  });
}

export function listCategoryReferences(db: Database, brandId: string, categoryId: string) {
  return db
    .select({ id: references.id, image: references.image })
    .from(references)
    .innerJoin(referenceCategories, eq(referenceCategories.referenceId, references.id))
    .where(and(eq(references.brandId, brandId), eq(referenceCategories.categoryId, categoryId), isNull(references.archivedAt)))
    .orderBy(asc(references.createdAt), asc(references.id))
    .limit(6);
}

export function listBrandBatches(db: Database, brandId: string) {
  return db
    .select()
    .from(batches)
    .where(eq(batches.brandId, brandId))
    .orderBy(asc(batches.createdAt), asc(batches.id));
}

export async function listBrandReviewImages(db: Database, brandId: string) {
  const rows = await db
    .select({ ...getTableColumns(variants), finalImage: attempts.output, qc: qcResults })
    .from(variants)
    .innerJoin(batches, eq(batches.id, variants.batchId))
    .innerJoin(attempts, eq(attempts.id, variants.selectedAttemptId))
    .leftJoin(qcResults, eq(qcResults.attemptId, attempts.id))
    .where(
      and(
        eq(batches.brandId, brandId),
        inArray(variants.status, ["completed", "review"]),
        isNotNull(attempts.output),
      ),
    )
    .orderBy(asc(variants.createdAt), asc(variants.id));
  return rows.map(({ qc, ...variant }) => {
    const result = qcResultSchema.safeParse(qc?.details);
    const errorCode = qc?.details.errorCode;
    return {
      ...variant,
      flagged: qc?.status === "failed",
      reasons: result.success ? result.data.reasons : typeof errorCode === "string" ? [errorCode] : [],
    };
  });
}

export async function listBrandRecords<T>(
  db: Database,
  brandId: string | undefined,
  query: (database: Database, id: string) => PromiseLike<T[]>,
): Promise<T[]> {
  return brandId ? await query(db, brandId) : [];
}
