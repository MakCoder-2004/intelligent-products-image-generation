import { and, count, countDistinct, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Database } from "./index.ts";
import { latestAttemptDecision } from "./review-queries.ts";
import { attempts, batches, products, references, variants } from "./schema.ts";

export async function getStudioOverview(db: Database, brandId: string, weekStart: Date) {
  const [inventory] = await db
    .select({
      products: count(),
      needsCategory: count(sql`case when ${products.categoryId} is null then ${products.id} end`),
    })
    .from(products)
    .where(eq(products.brandId, brandId));
  const [library] = await db
    .select({ references: count() })
    .from(references)
    .where(and(eq(references.brandId, brandId), isNull(references.archivedAt)));
  const current = latestAttemptDecision(db, variants.id, variants.selectedAttemptId).as(
    "current_decision",
  );
  const pending = isNull(current.action);
  const [reviews] = await db
    .select({
      pending: count(sql`case when ${pending} then ${variants.id} end`),
      batches: countDistinct(sql`case when ${pending} then ${batches.id} end`),
      approvedTotal: count(sql`case when ${eq(current.action, "approve")} then ${variants.id} end`),
      approved:
        count(sql`case when ${eq(current.action, "approve")} and ${gt(current.createdAt, weekStart)}
      then ${variants.id} end`),
    })
    .from(variants)
    .innerJoin(batches, eq(variants.batchId, batches.id))
    .innerJoin(attempts, eq(variants.selectedAttemptId, attempts.id))
    .leftJoinLateral(current, sql`true`)
    .where(
      and(
        eq(batches.brandId, brandId),
        inArray(variants.status, ["review", "completed"]),
        isNotNull(attempts.output),
      ),
    );
  return { inventory, library, reviews };
}
