import { providerIdSchema, type ProviderId } from "@ipig/core";
import { and, eq, inArray, lt, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./index.ts";
import { getProviderSetting, getSpendEntry } from "./queries.ts";
import { providerSettings, spendLedger } from "./schema.ts";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type LedgerRead = Pick<Database, "select">;
type SpendEntry = typeof spendLedger.$inferSelect;
const dispatchStateSchema = z.object({
  dispatched: z.literal(true),
  replayable: z.literal(false).optional(),
  needs_reconciliation: z.literal(true).optional(),
});
const reservationMaxAgeMs = 5 * 60 * 1000;

export const usdSchema = z.string().regex(/^\d{1,6}(?:\.\d{1,6})?$/);
const microsPerDollar = 1_000_000;
const warningPercent = 80;

export function usdToMicros(usd: string) {
  return Math.round(Number(usd) * microsPerDollar);
}

export function summarizeBudget(
  spentMicros: number,
  reservedMicros: number,
  capMicros: number | null,
) {
  const committedMicros = spentMicros + reservedMicros;
  const reached = capMicros !== null && committedMicros >= capMicros;
  return {
    spentMicros,
    reservedMicros,
    capMicros,
    reached,
    warningPercent,
    warning: capMicros !== null && !reached && committedMicros * 100 >= capMicros * warningPercent,
  };
}

type Budget = ReturnType<typeof summarizeBudget>;

export function fitsBudget(budget: Budget, estimatedCostMicros: number) {
  return (
    budget.capMicros === null ||
    (!budget.reached &&
      estimatedCostMicros <= budget.capMicros - budget.spentMicros - budget.reservedMicros)
  );
}

async function readBudget(
  db: LedgerRead,
  id: ProviderId,
  capUsd: string | null,
  excludeId?: string,
) {
  const [totals] = await db
    .select({
      spent: sql<string>`coalesce(sum(coalesce(${spendLedger.actualCostUsd}, ${spendLedger.estimatedCostUsd}))
      filter (where ${spendLedger.status} = 'recorded'), 0)::text`,
      reserved: sql<string>`coalesce(sum(${spendLedger.estimatedCostUsd})
      filter (where ${spendLedger.status} = 'reserved'), 0)::text`,
    })
    .from(spendLedger)
    .where(
      and(eq(spendLedger.provider, id), excludeId ? ne(spendLedger.id, excludeId) : undefined),
    );

  return summarizeBudget(
    usdToMicros(totals.spent),
    usdToMicros(totals.reserved),
    capUsd === null ? null : usdToMicros(capUsd),
  );
}

export async function getProviderBudget(db: Database, id: ProviderId) {
  const setting = await getProviderSetting(db, id);
  return readBudget(db, id, setting?.budgetCapUsd ?? null);
}

export async function canSpend(
  db: Database | Transaction,
  id: ProviderId,
  estimatedCostUsd: string,
) {
  const budget = await getProviderBudget(db, id);
  return fitsBudget(budget, usdToMicros(usdSchema.parse(estimatedCostUsd)));
}

function lockProvider(tx: Transaction, id: ProviderId) {
  return tx.execute(
    sql`select pg_advisory_xact_lock(187420800, ${providerIdSchema.options.indexOf(id)})`,
  );
}

export async function setProviderBudgetCap(
  db: Database,
  provider: ProviderId,
  input: string | null,
) {
  const budgetCapUsd = usdSchema.nullable().parse(input);
  await db.transaction(async (tx) => {
    await lockProvider(tx, provider);
    await tx
      .insert(providerSettings)
      .values({ provider, budgetCapUsd, enabled: true })
      .onConflictDoUpdate({ target: providerSettings.provider, set: { budgetCapUsd } });
  });
}

export function spendKey(jobId: string, attempt: number) {
  return `${z.uuid().parse(jobId)}:${z.int().positive().parse(attempt)}`;
}

export async function latestJobSpend(db: Database, jobId: string, maxAttempts: number) {
  const keys = Array.from({ length: maxAttempts }, (_, index) => spendKey(jobId, index + 1));
  const rows = await db.select().from(spendLedger).where(inArray(spendLedger.idempotencyKey, keys));
  const latest = rows
    .sort((a, b) => keys.indexOf(b.idempotencyKey) - keys.indexOf(a.idempotencyKey))
    .at(0);
  return latest && { attempt: keys.indexOf(latest.idempotencyKey) + 1, outcome: latest.outcome };
}

const spendCallSchema = z.object({
  jobId: z.uuid(),
  attempt: z.int().positive(),
  provider: providerIdSchema,
  model: z.string().min(1),
  operation: z.string().min(1),
  estimatedCostUsd: usdSchema,
  batchId: z.uuid().optional(),
  attemptId: z.uuid().optional(),
});
export type SpendCall = z.infer<typeof spendCallSchema>;

export async function reserveSpend(db: Database, input: SpendCall) {
  const { jobId, attempt, ...call } = spendCallSchema.parse(input);
  const idempotencyKey = spendKey(jobId, attempt);

  return db.transaction(async (tx) => {
    await lockProvider(tx, call.provider);
    const existing = await getSpendEntry(tx, idempotencyKey);
    if (existing) {
      if (
        existing.provider !== call.provider ||
        existing.operation !== call.operation ||
        existing.batchId !== (call.batchId ?? null) ||
        existing.attemptId !== (call.attemptId ?? null)
      ) {
        throw new Error("A spend key was reused for a different call");
      }
      return existing;
    }

    const setting = await getProviderSetting(tx, call.provider);
    if (setting?.enabled === false) return "disabled";
    if (!(await canSpend(tx, call.provider, call.estimatedCostUsd))) return "cap";

    const [row] = await tx
      .insert(spendLedger)
      .values({ ...call, idempotencyKey })
      .returning();
    return row;
  });
}

async function lockSpendEntry(tx: Transaction, id: string) {
  const [entry] = await tx.select().from(spendLedger).where(eq(spendLedger.id, id)).for("update");
  if (!entry) throw new Error("Spend reservation is missing");
  return entry;
}

export async function dispatchSpend(
  db: Database,
  reservation: SpendEntry,
  { replayable = false, signal }: { replayable?: boolean; signal?: AbortSignal } = {},
) {
  if (reservation.status !== "reserved" || reservation.outcome !== null) return;
  return db.transaction(async (tx) => {
    await lockProvider(tx, reservation.provider);
    const entry = await lockSpendEntry(tx, reservation.id);
    signal?.throwIfAborted();
    if (entry.status !== "reserved" || entry.outcome !== null) return;

    const setting = await getProviderSetting(tx, entry.provider);
    if (setting?.enabled === false) return "disabled";
    const budget = await readBudget(tx, entry.provider, setting?.budgetCapUsd ?? null, entry.id);
    if (!fitsBudget(budget, usdToMicros(entry.estimatedCostUsd))) return "cap";

    const outcome = { dispatched: true, ...(replayable ? {} : { replayable: false }) };
    await tx.update(spendLedger).set({ outcome }).where(eq(spendLedger.id, entry.id));
    return "dispatched";
  });
}

function reconcileTerminalReservations(db: Database, filter: SQL) {
  const wasDispatched = sql`${spendLedger.outcome} @> '{"dispatched":true}'::jsonb`;
  return db
    .update(spendLedger)
    .set({
      status: sql`case when ${wasDispatched} then ${spendLedger.status} else 'released' end`,
      outcome: sql`case when ${wasDispatched}
        then ${spendLedger.outcome} || '{"needs_reconciliation":true}'::jsonb
        else ${spendLedger.outcome} end`,
    })
    .where(
      and(
        eq(spendLedger.status, "reserved"),
        filter,
        sql`(${spendLedger.outcome} @> '{"needs_reconciliation":true}'::jsonb) is not true`,
        sql`not exists (
      select 1 from pgboss.job
      where id::text = split_part(${spendLedger.idempotencyKey}, ':', 1)
        and state in ('created', 'retry', 'active')
    )`,
      ),
    );
}

export function releaseJobReservations(db: Database, jobId: string) {
  return reconcileTerminalReservations(
    db,
    sql`starts_with(${spendLedger.idempotencyKey}, ${`${z.uuid().parse(jobId)}:`})`,
  );
}

export function reconcileReservations(
  db: Database,
  before = new Date(Date.now() - reservationMaxAgeMs),
) {
  return reconcileTerminalReservations(db, lt(spendLedger.updatedAt, before));
}

export async function settleSpend(
  db: Database,
  id: string,
  { dispatchedNow, replayable }: { dispatchedNow: boolean; replayable: boolean },
  execute: (entry: SpendEntry) => Promise<{
    status: "recorded" | "released";
    outcome: unknown;
  }>,
) {
  return db.transaction(async (tx) => {
    const entry = await lockSpendEntry(tx, id);
    if (entry.status !== "reserved") return entry.outcome;

    const state = dispatchStateSchema.safeParse(entry.outcome);
    if (state.success) {
      if (state.data.needs_reconciliation) return entry.outcome;
      if (!dispatchedNow && (!replayable || state.data.replayable === false)) {
        // Keep the reservation because the interrupted call may already have reached the provider.
        const outcome = { ...state.data, needs_reconciliation: true };
        await tx.update(spendLedger).set({ outcome }).where(eq(spendLedger.id, id));
        return outcome;
      }
    }

    const result = await execute(entry);
    await tx.update(spendLedger).set(result).where(eq(spendLedger.id, id));
    return result.outcome;
  });
}
