import { and, desc, eq, gte, isNotNull, sql, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./index.ts";
import { getProviderBudget } from "./ledger.ts";
import { latestAttemptDecision } from "./review-queries.ts";
import { attempts, batches, categories, products, qcResults, spendLedger, variants } from "./schema.ts";

export const spendRangeSchema = z.enum(["7", "14", "all"]);
export type SpendRange = z.infer<typeof spendRangeSchema>;

function rangeStart(range: SpendRange, now: Date) {
  if (range === "all") return;
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - Number(range) + 1);
  return start;
}

const day = (value: SQLWrapper) => sql<string>`to_char(${value} at time zone 'UTC', 'YYYY-MM-DD')`;
const recordedCost = sql`coalesce(${spendLedger.actualCostUsd}, ${spendLedger.estimatedCostUsd})`;
const vision = sql`${spendLedger.operation} in (
  'extract-recipe', 'suggest-category', 'analyze-product', 'qc-variant', 'canvas-fidelity-qc'
)`;

export function listRecordedSpend(db: Database, range: SpendRange, now: Date, limit?: number) {
  const start = rangeStart(range, now);
  const query = db.select({
    at: spendLedger.createdAt,
    operation: spendLedger.operation,
    batch: batches.name,
    batchId: spendLedger.batchId,
    sku: products.sku,
    position: variants.position,
    provider: spendLedger.provider,
    model: spendLedger.model,
    cost: sql<string>`${recordedCost}::text`,
  }).from(spendLedger)
    .leftJoin(batches, eq(batches.id, spendLedger.batchId))
    .leftJoin(attempts, eq(attempts.id, spendLedger.attemptId))
    .leftJoin(variants, eq(variants.id, attempts.variantId))
    .leftJoin(products, eq(products.id, variants.productId))
    .where(and(eq(spendLedger.status, "recorded"), start ? gte(spendLedger.createdAt, start) : undefined))
    .orderBy(desc(spendLedger.createdAt), desc(spendLedger.id));
  return limit === undefined ? query : query.limit(limit);
}

export type QualityTotals = {
  images: number;
  qc: number;
  passed: number;
  reviewed: number;
  approved: number;
};

export function getSpendDashboard(db: Database, range: SpendRange, now = new Date()) {
  const start = rangeStart(range, now);
  const spendDay = day(spendLedger.createdAt);
  const imageDay = day(attempts.createdAt);
  return db.transaction(async (tx) => {
    const spend = await tx.select({
      provider: spendLedger.provider,
      date: spendDay,
      cost: sql<number>`sum(${recordedCost})::float8`,
      visionCost: sql<number>`coalesce(sum(${recordedCost}) filter (where ${vision}), 0)::float8`,
      visionCalls: sql<number>`count(*) filter (where ${vision})::int`,
    }).from(spendLedger)
      .where(and(eq(spendLedger.status, "recorded"), start ? gte(spendLedger.createdAt, start) : undefined))
      .groupBy(spendLedger.provider, spendDay);

    const current = latestAttemptDecision(tx, variants.id, variants.selectedAttemptId).as("spend_decision");
    const isCurrent = sql`${attempts.id} = ${variants.selectedAttemptId}`;
    const quality = await tx.select({
      provider: attempts.provider,
      categoryId: products.categoryId,
      categoryAr: categories.nameAr,
      date: imageDay,
      images: sql<number>`count(*)::int`,
      qc: sql<number>`count(${qcResults.id})::int`,
      passed: sql<number>`count(*) filter (where ${qcResults.status} = 'passed')::int`,
      reviewed: sql<number>`count(*) filter (where ${isCurrent} and ${current.action} in ('approve', 'reject'))::int`,
      approved: sql<number>`count(*) filter (where ${isCurrent} and ${current.action} = 'approve')::int`,
    }).from(attempts)
      .innerJoin(variants, eq(variants.id, attempts.variantId))
      .innerJoin(products, eq(products.id, variants.productId))
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .leftJoin(qcResults, eq(qcResults.attemptId, attempts.id))
      .leftJoinLateral(current, isCurrent)
      .where(and(eq(attempts.status, "succeeded"), isNotNull(attempts.output),
        start ? gte(attempts.createdAt, start) : undefined))
      .groupBy(attempts.provider, products.categoryId, categories.nameAr, imageDay);

    const budget = await getProviderBudget(tx, "openai");
    const ledger = await listRecordedSpend(tx, range, now, 5);
    const empty = (): QualityTotals => ({ images: 0, qc: 0, passed: 0, reviewed: 0, approved: 0 });
    const byProvider = { openai: { ...empty(), cost: 0 }, codex: { ...empty(), cost: 0 } };
    const byCategory = new Map<string | null, QualityTotals & { name: string | null }>();
    const byDay = new Map<string, { date: string; openai: number; codex: number; cost: number }>();
    const chartDay = (date: string) => {
      const value = byDay.get(date) ?? { date, openai: 0, codex: 0, cost: 0 };
      byDay.set(date, value);
      return value;
    };
    for (const cursor = start && new Date(start); cursor && cursor <= now; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      chartDay(cursor.toISOString().slice(0, 10));
    }
    function add(target: QualityTotals, metrics: QualityTotals) {
      for (const key of ["images", "qc", "passed", "reviewed", "approved"] as const) target[key] += metrics[key];
    }
    for (const row of quality) {
      add(byProvider[row.provider], row);
      const category = byCategory.get(row.categoryId) ?? { ...empty(), name: row.categoryAr };
      add(category, row);
      byCategory.set(row.categoryId, category);
      chartDay(row.date)[row.provider] += row.images;
    }
    let visionCost = 0;
    let visionCalls = 0;
    for (const row of spend) {
      byProvider[row.provider].cost += row.cost;
      chartDay(row.date).cost += row.cost;
      visionCost += row.visionCost;
      visionCalls += row.visionCalls;
    }
    return {
      byProvider, byCategory: [...byCategory.entries()], days: [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)),
      visionCost, visionCalls, budget, ledger,
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
