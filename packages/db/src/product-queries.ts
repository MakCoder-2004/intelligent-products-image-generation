import { randomUUID } from "node:crypto";
import {
  productAnalysisJobSchema,
  categorySlugSchema,
  productHighConfidence,
  productObservationFromSaved,
  type ProductAnalysis,
  type ProductAnalysisJob,
  type ProductAttributes,
} from "@ipig/core";
import { and, asc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { fromDrizzle, type PgBoss } from "pg-boss";
import type { Database } from "./index.ts";
import { categories, products } from "./schema.ts";
import { createCategoryWithRules } from "./queries.ts";
import { defaultCategories } from "./seed/categories.ts";

export type Product = typeof products.$inferSelect;

const analysisStatus = sql<string>`${products.attributes}->>'status'`;
const analysisJobId = sql<string>`${products.attributes}->>'jobId'`;
const suggestedId = sql<string | null>`coalesce(${products.suggestedCategoryId}, (
  select ${categories.id} from ${categories} where ${categories.slug} = (${products.attributes}#>>'{analysis,category,suggested}')
))`;
const targetResolved = or(
  and(
    sql`${products.attributes}#>>'{analysis,target,ambiguous}' is distinct from 'true'`,
    sql`coalesce(${products.attributes}#>'{analysis,target,competingTargets}', '[]'::jsonb) = '[]'::jsonb`,
  ),
  sql`nullif(btrim(${products.attributes}->>'resolvedTarget'), '') is not null`,
);
const readyForCategory = and(
  or(isNull(analysisStatus), eq(analysisStatus, "completed")),
  targetResolved,
);

function inBrand(brandId: string, productId: string) {
  return and(eq(products.brandId, brandId), eq(products.id, productId));
}

export async function getBrandProduct(db: Database, brandId: string, productId: string) {
  const [product] = await db.select().from(products).where(inBrand(brandId, productId));
  return product;
}

export function listProductCategories(db: Database) {
  return db
    .select({
      id: categories.id,
      slug: categories.slug,
      nameAr: categories.nameAr,
      nameEn: categories.nameEn,
    })
    .from(categories)
    .orderBy(asc(categories.nameEn));
}

export async function listBatchEligibleProducts(db: Database, brandId: string) {
  const rows = await db
    .select({ product: products, confirmedCategory: categories.slug })
    .from(products)
    .innerJoin(categories, eq(products.categoryId, categories.id))
    .where(
      and(
        eq(products.brandId, brandId),
        readyForCategory,
      ),
    )
    .orderBy(asc(products.sku));
  return rows.map(({ product, confirmedCategory }) => ({
    ...product,
    confirmedCategory,
    observation: productObservationFromSaved({ ...product, confirmedCategory }),
  }));
}

export function createProductWithAnalysisJob(
  db: Database,
  boss: PgBoss,
  input: {
    brandId: string;
    productId: string;
    sku: string;
    filename: string;
    image: Product["image"];
    provider: ProductAnalysisJob["provider"];
  },
) {
  const { brandId, productId, sku, filename, image, provider } = input;
  const job = productAnalysisJobSchema.parse({ source: "product", brandId, productId, provider });
  return db.transaction(async (tx) => {
    const row = {
      id: productId,
      brandId,
      sku,
      image,
      attributes: { jobId: productId, filename, status: "queued" as const },
    };
    const [inserted] = await tx.insert(products).values(row).onConflictDoNothing().returning();
    if (!inserted) {
      const [existing] = await tx.select().from(products).where(inBrand(brandId, productId));
      if (existing) return false;
      // The brand already has the filename SKU. Include the upload ID to keep retries stable.
      const [withSuffix] = await tx
        .insert(products)
        .values({ ...row, sku: `${sku.slice(0, 163)}-${productId}` })
        .onConflictDoNothing()
        .returning({ id: products.id });
      if (!withSuffix) {
        const [retry] = await tx
          .select({ id: products.id })
          .from(products)
          .where(inBrand(brandId, productId));
        if (retry) return false;
        throw new Error("Could not assign a unique product SKU");
      }
    }
    const queued = await boss.send("analyze-product", job, {
      id: productId,
      db: fromDrizzle(tx, sql),
    });
    if (!queued) throw new Error("Could not enqueue product analysis");
    return true;
  });
}

export async function finishProductAnalysis(
  db: Database,
  job: ProductAnalysisJob,
  jobId: string,
  filename: string,
  analysis: ProductAnalysis,
) {
  const { suggested, confidence } = analysis.category;
  const suggestedCategory = categorySlugSchema.safeParse(suggested);
  const [category] = suggestedCategory.success
    ? await db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.slug, suggestedCategory.data))
    : [];
  const preset = defaultCategories.find(({ slug }) => slug === suggested);
  const proposal = preset && {
    nameAr: preset.nameAr, nameEn: preset.nameEn,
    rules: preset.rules.map(({ shotType, bodyPlacement, props }) => ({ shotType, bodyPlacement: bodyPlacement ?? null, props: props ?? [] })),
  };
  const savedAnalysis = proposal ? { ...analysis, category: { ...analysis.category, proposal } } : analysis;
  await db
    .update(products)
    .set({
      suggestedCategoryId: category?.id ?? null,
      categoryConfidence: confidence,
      attributes: { status: "completed", jobId, filename, analysis: savedAnalysis },
    })
    .where(
      and(
        inBrand(job.brandId, job.productId),
        eq(analysisStatus, "queued"),
        eq(analysisJobId, jobId),
      ),
    );
}

export async function failProductAnalysis(db: Database, job: ProductAnalysisJob, jobId: string) {
  await db
    .update(products)
    .set({
      attributes: sql`${products.attributes} || ${JSON.stringify({ status: "failed", provider: job.provider })}::jsonb`,
    })
    .where(
      and(
        inBrand(job.brandId, job.productId),
        eq(analysisStatus, "queued"),
        eq(analysisJobId, jobId),
      ),
    );
}

export function retryProductAnalysis(
  db: Database,
  boss: PgBoss,
  brandId: string,
  productId: string,
) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(products).where(inBrand(brandId, productId)).for("update");
    const state = row?.attributes;
    if (!state || !("status" in state) || state.status !== "failed") return false;

    const queueDb = fromDrizzle(tx, sql);
    let provider = state.provider;
    if (!provider) {
      const previous = await boss.getJobById("analyze-product", state.jobId, { db: queueDb });
      const payload = productAnalysisJobSchema.safeParse(previous?.data);
      provider = payload.success ? payload.data.provider : "openai";
    }
    const job = productAnalysisJobSchema.parse({ source: "product", brandId, productId, provider });
    const jobId = randomUUID();
    await tx
      .update(products)
      .set({ attributes: { status: "queued", jobId, filename: state.filename } })
      .where(inBrand(brandId, productId));
    const queued = await boss.send("analyze-product", job, { id: jobId, db: queueDb });
    if (!queued) throw new Error("Could not enqueue product analysis");
    return true;
  });
}

export async function confirmProductSuggestions(
  db: Database,
  brandId: string,
  selection: { ids: string[] } | { highConfidence: true },
) {
  const updated = await db
    .update(products)
    .set({
      categoryId: suggestedId,
    })
    .where(
      and(
        eq(products.brandId, brandId),
        isNull(products.categoryId),
        sql`${suggestedId} is not null`,
        readyForCategory,
        "ids" in selection
          ? inArray(products.id, selection.ids)
          : gte(products.categoryConfidence, productHighConfidence),
      ),
    )
    .returning({ id: products.id });
  return updated.length;
}

export function approveNewProductCategory(db: Database, brandId: string, productId: string, expected: string) {
  return db.transaction(async (tx) => {
    const [product] = await tx.select().from(products)
      .where(and(inBrand(brandId, productId), readyForCategory)).for("update");
    const state = product?.attributes;
    if (!product || !state || !("status" in state) || state.status !== "completed") return false;
    const { suggested, proposal } = state.analysis.category;
    if (suggested !== expected || !proposal || !categorySlugSchema.safeParse(suggested).success) return false;
    if (product.categoryId) return false;
    const { nameAr, nameEn, rules } = proposal;
    const created = await createCategoryWithRules(tx, { slug: suggested, nameAr, nameEn }, rules);
    const category = created ?? await tx.query.categories.findFirst({ where: eq(categories.slug, suggested) });
    if (!category) throw new Error("Approved category could not be found");
    await tx.update(products).set({ categoryId: category.id, suggestedCategoryId: category.id }).where(inBrand(brandId, productId));
    return true;
  });
}

export async function setProductCategory(
  db: Database,
  brandId: string,
  productId: string,
  slug: string,
) {
  const [category] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.slug, categorySlugSchema.parse(slug)));
  if (!category) return false;
  const [updated] = await db
    .update(products)
    .set({ categoryId: category.id })
    .where(and(inBrand(brandId, productId), readyForCategory))
    .returning({ id: products.id });
  return !!updated;
}

export function saveProductDetails(
  db: Database,
  brandId: string,
  productId: string,
  fields: {
    sku: string; attributes?: ProductAttributes; resolvedTarget?: string;
    nameAr?: string | null; nameEn?: string | null; price?: string | null;
  },
) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(products).where(inBrand(brandId, productId)).for("update");
    if (!row) return false;
    const previous = row.attributes;
    const completed = "status" in previous && previous.status === "completed";
    if ((fields.attributes || fields.resolvedTarget) && !completed) return false;
    const attributes = completed
      ? {
          ...previous,
          editedAttributes: fields.attributes ?? previous.editedAttributes,
          resolvedTarget: fields.resolvedTarget ?? previous.resolvedTarget,
        }
      : previous;
    await tx
      .update(products)
      .set({ sku: fields.sku, attributes, nameAr: fields.nameAr, nameEn: fields.nameEn, price: fields.price })
      .where(inBrand(brandId, productId));
    return true;
  });
}
