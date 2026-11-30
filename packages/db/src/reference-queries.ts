import { referenceSchema, styleRecipeSchema, type ProviderId } from "@ipig/core";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { fromDrizzle } from "pg-boss";
import { z } from "zod";
import { getReferenceFeedback } from "./feedback-queries.ts";
import type { Database } from "./index.ts";
import { enqueueJob, type createBoss } from "./jobs.ts";
import { getPlannerCategoryRule } from "./queries.ts";
import { categories, referenceCategories, references, styleRecipes, variants } from "./schema.ts";
import { defaultCategories } from "./seed/categories.ts";
import type { StoredImage } from "./storage.ts";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Boss = ReturnType<typeof createBoss>;
const idle = or(
  inArray(references.extractionStatus, ["failed", "completed"]),
  isNull(references.extractionJobId),
);

function activeBrandReference(brandId: string, id?: string) {
  return and(
    eq(references.brandId, brandId),
    isNull(references.archivedAt),
    id ? eq(references.id, id) : undefined,
  );
}

const categorySlugs = sql<string[]>`array(
  select ${categories.slug} from ${referenceCategories}
  join ${categories} on ${categories.id} = ${referenceCategories.categoryId}
  where ${referenceCategories.referenceId} = ${references.id}
  order by ${categories.slug}
)`;

export function listReferenceLibrary(db: Database, brandId: string) {
  const usage = db
    .select({
      referenceId: variants.referenceId,
      count: sql<number>`count(*)::integer`.as("count"),
    })
    .from(variants)
    .groupBy(variants.referenceId)
    .as("reference_usage");
  return db
    .select({
      reference: references,
      styleRecipe: styleRecipes,
      categories: categorySlugs,
      used: sql<number>`coalesce(${usage.count}, 0)`,
    })
    .from(references)
    .leftJoin(styleRecipes, eq(styleRecipes.referenceId, references.id))
    .leftJoin(usage, eq(usage.referenceId, references.id))
    .where(activeBrandReference(brandId))
    .orderBy(desc(references.createdAt), desc(references.id));
}

export async function listPlannerReferences(db: Database, brandId: string) {
  const rows = await db
    .select({ id: references.id, categories: categorySlugs, recipe: styleRecipes.recipe })
    .from(references)
    .innerJoin(styleRecipes, eq(styleRecipes.referenceId, references.id))
    .where(activeBrandReference(brandId))
    .orderBy(references.id);
  const { byReference } = await getReferenceFeedback(db, brandId);
  return z.array(referenceSchema).parse(rows.map((row) => ({
    ...row, reviewFeedback: byReference.get(row.id),
  })));
}

export async function listReferenceCategories(db: Database) {
  const rows = await db
    .select()
    .from(categories)
    .where(
      inArray(
        categories.slug,
        defaultCategories.map(({ slug }) => slug),
      ),
    );
  const bySlug = new Map(rows.map((row) => [row.slug, row]));
  return defaultCategories.flatMap(({ slug }) => bySlug.get(slug) ?? []);
}

export async function listReferenceShotRules(db: Database) {
  const seeded = await listReferenceCategories(db);
  const rules = [];
  // Sequential: the caller may hold a single pg client.
  for (const { slug } of seeded) rules.push(await getPlannerCategoryRule(db, slug));
  return rules.filter((rule) => rule !== undefined);
}

function enqueueExtraction(
  tx: Transaction,
  boss: Boss,
  brandId: string,
  referenceId: string,
  provider: ProviderId,
) {
  return enqueueJob(
    boss,
    "extract-recipe",
    { source: "reference", brandId, referenceId, provider },
    {
      db: fromDrizzle(tx, sql),
    },
  );
}

export function createQueuedReference(
  db: Database,
  boss: Boss,
  input: {
    id: string;
    brandId: string;
    fileName: string;
    image: StoredImage;
    provider: ProviderId;
  },
) {
  return db.transaction(async (tx) => {
    const { id, brandId, fileName, image, provider } = input;
    const extractionJobId = await enqueueExtraction(tx, boss, brandId, id, provider);
    await tx
      .insert(references)
      .values({ id, brandId, fileName, image, extractionJobId, extractionProvider: provider });
  });
}

export function requeueReferenceExtraction(
  db: Database,
  boss: Boss,
  brandId: string,
  id: string,
  provider: ProviderId,
) {
  return db.transaction(async (tx) => {
    const [reference] = await tx
      .update(references)
      .set({ extractionStatus: "pending", extractionProvider: provider, updatedAt: new Date() })
      .where(and(activeBrandReference(brandId, id), idle))
      .returning({ id: references.id });
    if (!reference) return false;
    const extractionJobId = await enqueueExtraction(tx, boss, brandId, id, provider);
    await tx.update(references).set({ extractionJobId }).where(eq(references.id, id));
    return true;
  });
}

export async function archiveReference(db: Database, brandId: string, id: string) {
  const now = new Date();
  const result = await db
    .update(references)
    .set({ archivedAt: now, updatedAt: now })
    .where(activeBrandReference(brandId, id))
    .returning({ id: references.id });
  return result.length > 0;
}

const inFlight = inArray(references.extractionStatus, ["pending", "running"]);

export async function startReferenceExtraction(
  db: Database,
  brandId: string,
  id: string,
  jobId: string,
) {
  const [row] = await db
    .update(references)
    .set({ extractionStatus: "running", updatedAt: new Date() })
    .where(and(activeBrandReference(brandId, id), eq(references.extractionJobId, jobId), inFlight))
    .returning({ image: references.image });
  return row;
}

export async function failReferenceExtraction(db: Database, jobId: string) {
  await db
    .update(references)
    .set({ extractionStatus: "failed", updatedAt: new Date() })
    .where(and(eq(references.extractionJobId, jobId), isNull(references.archivedAt), inFlight));
}

async function replaceReferenceCategories(tx: Transaction, referenceId: string, slugs: string[]) {
  const categoryIds = (await listReferenceCategories(tx)).filter(({ slug }) =>
    slugs.includes(slug),
  );
  if (categoryIds.length !== new Set(slugs).size) throw new Error("Unknown reference category");
  await tx.delete(referenceCategories).where(eq(referenceCategories.referenceId, referenceId));
  if (categoryIds.length) {
    await tx
      .insert(referenceCategories)
      .values(categoryIds.map(({ id }) => ({ referenceId, categoryId: id })));
  }
}

export function completeReferenceExtraction(
  db: Database,
  brandId: string,
  id: string,
  jobId: string,
  input: {
    recipe: unknown;
    categories: string[];
    provider: ProviderId;
    model: string;
    estimatedCostUsd: string;
  },
) {
  const { recipe: raw, categories: slugs, ...provenance } = input;
  const recipe = styleRecipeSchema.parse(raw);
  return db.transaction(async (tx) => {
    const now = new Date();
    const [reference] = await tx
      .update(references)
      .set({ extractionStatus: "completed", updatedAt: now })
      .where(
        and(activeBrandReference(brandId, id), eq(references.extractionJobId, jobId), inFlight),
      )
      .returning({ id: references.id });
    if (!reference) return;
    await tx
      .insert(styleRecipes)
      .values({ referenceId: id, recipe, ...provenance })
      .onConflictDoUpdate({
        target: styleRecipes.referenceId,
        set: { recipe, ...provenance, updatedAt: now },
      });
    await replaceReferenceCategories(tx, id, slugs);
  });
}

export function saveReferenceRecipe(
  db: Database,
  brandId: string,
  id: string,
  raw: unknown,
  slugs: string[],
) {
  const recipe = styleRecipeSchema.parse(raw);
  return db.transaction(async (tx) => {
    const now = new Date();
    const [reference] = await tx
      .update(references)
      .set({ updatedAt: now })
      .where(and(activeBrandReference(brandId, id), idle))
      .returning({ id: references.id });
    if (!reference) return false;
    const [saved] = await tx
      .update(styleRecipes)
      .set({ recipe, updatedAt: now })
      .where(eq(styleRecipes.referenceId, id))
      .returning({ id: styleRecipes.id });
    if (!saved) return false;
    await replaceReferenceCategories(tx, id, slugs);
    return true;
  });
}
