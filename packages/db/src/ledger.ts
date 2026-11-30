import { providerIdSchema, variantCostByProvider, type ProviderId } from "@ipig/core";
import { and, desc, eq, inArray, lt, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./index.ts";
import { getProviderSetting, getSpendEntry } from "./queries.ts";
import { batches, providerSettings, spendLedger } from "./schema.ts";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type LedgerRead = Pick<Database, "select">;
type SpendEntry = typeof spendLedger.$inferSelect;
const imageJobSchema = z.object({ image_job_id: z.uuid().optional() });
const undispatchedJobSchema = z.strictObject({ image_job_id: z.uuid() });
const dispatchStateSchema = imageJobSchema.extend({
  dispatched: z.literal(true),
  replayable: z.literal(false).optional(),
  needs_reconciliation: z.literal(true).optional(),
});
const reservationMaxAgeMs = 5 * 60 * 1000;
const qcReservationSchema = z.strictObject({
  image_job_id: z.uuid(),
  qc_held: z.literal(true).optional(),
});
const batchBlockedSchema = z.strictObject({ batch_blocked: z.literal(true) });
type BatchStatus = typeof batches.$inferSelect.status;
export type BatchSpendGuard = (tx: Transaction, status: BatchStatus) => Promise<boolean>;

export function batchAllowsSpend(status: BatchStatus) {
  return status !== "paused" && status !== "canceled";
}

async function lockSpendBatch(tx: Transaction, id: string | null | undefined) {
  if (!id) return;
  // Take this lock before provider/ledger locks, in the same order as batch controls.
  const [batch] = await tx
    .select({ status: batches.status })
    .from(batches)
    .where(eq(batches.id, id))
    .for("update");
  return batch?.status;
}

function isPendingSpend(entry: SpendEntry) {
  return (
    entry.status === "reserved" &&
    (entry.outcome === null || qcReservationSchema.safeParse(entry.outcome).success)
  );
}

async function batchSpendBlocked(
  tx: Transaction,
  status: BatchStatus | undefined,
  entry: SpendEntry | undefined,
  guard: BatchSpendGuard | undefined,
) {
  if (batchBlockedSchema.safeParse(entry?.outcome).success) return true;
  if (status === undefined || (entry && !isPendingSpend(entry) && entry.operation !== "locate-product"))
    return false;
  const allowed = guard ? await guard(tx, status) : batchAllowsSpend(status);
  if (allowed) return false;
  if (entry && isPendingSpend(entry)) {
    await tx
      .update(spendLedger)
      .set({ status: "released", outcome: { batch_blocked: true } })
      .where(eq(spendLedger.id, entry.id));
  }
  return true;
}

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

export async function latestQcSpend(db: Database, attemptId: string) {
  // Resuming QC changes its queue job ID. Count calls across those deliveries.
  const attempt = sql<number>`split_part(${spendLedger.idempotencyKey}, ':', 2)::int`;
  const [latest] = await db
    .select({ attempt, outcome: spendLedger.outcome })
    .from(spendLedger)
    .where(
      and(
        eq(spendLedger.attemptId, attemptId),
        eq(spendLedger.operation, "qc-variant"),
        sql`(${spendLedger.outcome} @> '{"batch_blocked":true}'::jsonb) is not true`,
      ),
    )
    .orderBy(desc(attempt))
    .limit(1);
  return latest;
}

const spendCallSchema = z.object({
  jobId: z.uuid(),
  imageJobId: z.uuid().optional(),
  attempt: z.int().positive(),
  provider: providerIdSchema,
  model: z.string().min(1),
  operation: z.string().min(1),
  estimatedCostUsd: usdSchema,
  batchId: z.uuid().optional(),
  attemptId: z.uuid().optional(),
});
export type SpendCall = z.infer<typeof spendCallSchema>;

export async function reserveSpend(db: Database, input: SpendCall, guard?: BatchSpendGuard) {
  const { jobId, imageJobId, attempt, ...call } = spendCallSchema.parse(input);
  const idempotencyKey = spendKey(jobId, attempt);

  return db.transaction(async (tx) => {
    const batchStatus = await lockSpendBatch(tx, call.batchId);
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
    }
    // Product location keys outlive individual jobs. The caller holds the image lock.
    // Only reclaim rows without a dispatch checkpoint or a provider outcome.
    const reclaim =
      existing?.operation === "locate-product" &&
      existing.status === "released" &&
      (existing.outcome === null ||
        undispatchedJobSchema.safeParse(existing.outcome).success ||
        batchBlockedSchema.safeParse(existing.outcome).success);
    if (await batchSpendBlocked(tx, batchStatus, reclaim ? undefined : existing, guard))
      return "batch_blocked";
    if (existing && !reclaim) return existing;

    const setting = await getProviderSetting(tx, call.provider);
    if (setting?.enabled === false) return "disabled";
    if (!(await canSpend(tx, call.provider, call.estimatedCostUsd))) return "cap";

    const outcome = imageJobId ? { image_job_id: imageJobId } : null;
    if (existing) {
      const [row] = await tx
        .update(spendLedger)
        .set({ ...call, outcome, status: "reserved", updatedAt: new Date() })
        .where(eq(spendLedger.id, existing.id))
        .returning();
      return row;
    }
    const [row] = await tx
      .insert(spendLedger)
      .values({ ...call, idempotencyKey, outcome })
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
  {
    replayable = false,
    signal,
    qc,
    guard,
  }: { replayable?: boolean; signal?: AbortSignal; qc?: SpendCall; guard?: BatchSpendGuard } = {},
) {
  if (!isPendingSpend(reservation) && reservation.operation !== "locate-product") return;
  return db.transaction(async (tx) => {
    const batchStatus = await lockSpendBatch(tx, reservation.batchId);
    const providers = new Set([reservation.provider, ...(qc ? [qc.provider] : [])]);
    for (const provider of [...providers].sort()) await lockProvider(tx, provider);
    const entry = await lockSpendEntry(tx, reservation.id);
    signal?.throwIfAborted();
    if (await batchSpendBlocked(tx, batchStatus, entry, guard)) return "batch_blocked";
    if (!isPendingSpend(entry)) return;
    const qcReservation = qcReservationSchema.safeParse(entry.outcome);
    const held = qcReservation.data?.qc_held === true;

    const setting = await getProviderSetting(tx, entry.provider);
    if (held && setting?.enabled === false) return "disabled";
    // A held QC call was already authorized when its image was dispatched.
    if (!held) {
      const cost = usdToMicros(entry.estimatedCostUsd);
      const costs: [ProviderId, number][] = qc
        ? variantCostByProvider(entry.provider, qc.provider, cost, usdToMicros(qc.estimatedCostUsd))
        : [[entry.provider, cost]];
      for (const [provider, micros] of costs) {
        const config = provider === entry.provider ? setting : await getProviderSetting(tx, provider);
        const budget = await readBudget(tx, provider, config?.budgetCapUsd ?? null, entry.id);
        const refusal =
          config?.enabled === false ? "disabled" : !fitsBudget(budget, micros) ? "cap" : undefined;
        if (refusal) {
          if (qc) {
            await tx.update(spendLedger).set({ status: "released" }).where(eq(spendLedger.id, entry.id));
          }
          return refusal;
        }
      }
      if (qc) {
        const { jobId, imageJobId, attempt, ...call } = spendCallSchema.parse(qc);
        await tx.insert(spendLedger).values({
          ...call,
          idempotencyKey: spendKey(jobId, attempt),
          outcome: { qc_held: true, image_job_id: imageJobId ?? entry.idempotencyKey.split(":")[0] },
        });
      }
    }

    const outcome = {
      dispatched: true,
      ...(replayable ? {} : { replayable: false }),
      image_job_id: qcReservation.data?.image_job_id,
    };
    await tx.update(spendLedger).set({ outcome }).where(eq(spendLedger.id, entry.id));
    return "dispatched";
  });
}

export function releaseQcHold(db: Database, attemptId: string) {
  return db
    .update(spendLedger)
    .set({ status: "released" })
    .where(
      and(
        eq(spendLedger.idempotencyKey, spendKey(attemptId, 1)),
        eq(spendLedger.status, "reserved"),
        sql`${spendLedger.outcome} @> '{"qc_held":true}'::jsonb`,
      ),
    );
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
      where state in ('created', 'retry', 'active')
        and (id::text = split_part(${spendLedger.idempotencyKey}, ':', 1)
          or id::text = ${spendLedger.outcome} ->> 'image_job_id')
    )`,
      ),
    );
}

export function releaseJobReservations(db: Database, jobId: string) {
  const id = z.uuid().parse(jobId);
  return reconcileTerminalReservations(
    db,
    sql`(starts_with(${spendLedger.idempotencyKey}, ${`${id}:`})
      or ${spendLedger.outcome} ->> 'image_job_id' = ${id})`,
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
    outcome: Record<string, unknown>;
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

    const { status, outcome } = await execute(entry);
    const imageJobId = state.data?.image_job_id;
    const storedOutcome = imageJobId ? { ...outcome, image_job_id: imageJobId } : outcome;
    await tx.update(spendLedger).set({ status, outcome: storedOutcome }).where(eq(spendLedger.id, id));
    return storedOutcome;
  });
}
