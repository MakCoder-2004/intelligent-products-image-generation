import { summarizeReferenceFeedback, type ReferenceFeedback } from "@ipig/core";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Database } from "./index.ts";
import { latestAttemptDecision } from "./review-queries.ts";
import { attempts, batches, products, references, styleRecipes, variants } from "./schema.ts";

export async function getReferenceFeedback(db: Database, brandId: string) {
  const current = latestAttemptDecision(db, variants.id, variants.selectedAttemptId).as("feedback_decision");
  const rows = await db
    .select({
      referenceId: references.id,
      recipeId: styleRecipes.id,
      categoryId: products.categoryId,
      action: sql<"approve" | "reject">`${current.action}`,
      reason: current.reason,
      count: sql<number>`count(*)::int`,
    })
    .from(variants)
    .innerJoin(batches, eq(batches.id, variants.batchId))
    .innerJoin(products, eq(products.id, variants.productId))
    .innerJoin(references, and(eq(references.id, variants.referenceId), eq(references.brandId, brandId)))
    .innerJoin(attempts, eq(attempts.id, variants.selectedAttemptId))
    .leftJoin(styleRecipes, eq(styleRecipes.referenceId, references.id))
    .innerJoinLateral(current, sql`true`)
    .where(and(eq(batches.brandId, brandId), isNotNull(attempts.output), inArray(current.action, ["approve", "reject"])))
    .groupBy(references.id, styleRecipes.id, products.categoryId, current.action, current.reason);

  const grouped = new Map<string, typeof rows>();
  const categoryGroups = new Map<string | null, typeof rows>();
  for (const row of rows) {
    const entries = grouped.get(row.referenceId) ?? [];
    entries.push(row);
    grouped.set(row.referenceId, entries);
    const categoryEntries = categoryGroups.get(row.categoryId) ?? [];
    categoryEntries.push(row);
    categoryGroups.set(row.categoryId, categoryEntries);
  }
  const byReference = new Map<string, ReferenceFeedback>();
  const byReferenceCategory = [...grouped].flatMap(([referenceId, entries]) => {
    byReference.set(referenceId, summarizeReferenceFeedback(entries));
    const byCategory = new Map<string | null, typeof rows>();
    for (const row of entries) {
      const categoryRows = byCategory.get(row.categoryId) ?? [];
      categoryRows.push(row);
      byCategory.set(row.categoryId, categoryRows);
    }
    return [...byCategory].map(([categoryId, categoryRows]) => ({
      referenceId, recipeId: categoryRows[0].recipeId, categoryId,
      ...summarizeReferenceFeedback(categoryRows),
    }));
  });
  const byCategory = new Map(
    [...categoryGroups].map(([categoryId, entries]) => [categoryId, summarizeReferenceFeedback(entries)]),
  );
  return { byReference, byReferenceCategory, byCategory };
}
