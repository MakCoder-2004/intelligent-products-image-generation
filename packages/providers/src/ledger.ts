import type { Database } from "@ipig/db";
import {
  dispatchSpend,
  reserveSpend,
  settleSpend,
  type BatchSpendGuard,
  type SpendCall,
} from "@ipig/db/ledger";
import { z } from "zod";
import {
  BillingError,
  BudgetCapReached,
  getProviderErrorKind,
  InvalidOutput,
  NeedsReconciliation,
  providerErrorKindSchema,
  providerErrors,
  type ProviderCallContext,
} from "./types.ts";

export const spendFailureSchema = z.object({
  ok: z.literal(false),
  kind: providerErrorKindSchema,
  message: z.string(),
});
const outcomeSchema = z.union([
  z.object({ needs_reconciliation: z.literal(true) }),
  spendFailureSchema,
  z.object({ ok: z.literal(true), value: z.json() }),
]);

export class BatchSpendBlocked extends Error {}

function spendRefusal(reason: "cap" | "disabled" | "batch_blocked") {
  if (reason === "batch_blocked") return new BatchSpendBlocked("Batch dispatch was blocked");
  return reason === "cap"
    ? new BudgetCapReached("The call would exceed the provider budget cap")
    : new BillingError("The selected provider is disabled");
}

type ExecuteSpend<T> = (
  context: ProviderCallContext & { model: string; estimatedCostUsd: string },
) => Promise<T>;

// Execute returns the validated provider result. Generated images go to object storage; persist their keys.
export async function withSpend<T>(
  db: Database,
  call: SpendCall & {
    replayable?: boolean;
    signal?: AbortSignal;
    qc?: SpendCall;
    acquireSlot?: () => Promise<() => void>;
    guard?: BatchSpendGuard;
  } & ({ execute: ExecuteSpend<T> } | { prepare: () => Promise<ExecuteSpend<T>> }),
): Promise<T> {
  call.signal?.throwIfAborted();
  const reservation = await reserveSpend(db, call, call.guard);
  if (typeof reservation === "string") throw spendRefusal(reservation);

  const releaseSlot = reservation.status === "reserved" ? await call.acquireSlot?.() : undefined;
  try {
    const { replayable = false, signal, qc } = call;
    const execute =
      "execute" in call
        ? call.execute
        : reservation.status === "reserved"
          ? await call.prepare()
          : undefined;
    const dispatch = await dispatchSpend(db, reservation, { replayable, signal, qc, guard: call.guard });
    if (dispatch && dispatch !== "dispatched") throw spendRefusal(dispatch);

    const dispatchState = { dispatchedNow: dispatch === "dispatched", replayable };
    const rawOutcome = await settleSpend(db, reservation.id, dispatchState, async (entry) => {
      call.signal?.throwIfAborted();
      if (!execute) throw new Error("A spend checkpoint is missing its result");
      try {
        const value = await execute({
          idempotencyKey: entry.idempotencyKey,
          attempt: call.attempt,
          model: entry.model,
          estimatedCostUsd: entry.estimatedCostUsd,
          signal: call.signal,
        });
        call.signal?.throwIfAborted();
        const json = z.json().safeParse(value);
        if (!json.success) {
          throw new InvalidOutput("The provider result cannot be checkpointed as valid JSON");
        }
        return { status: "recorded", outcome: { ok: true, value: json.data } };
      } catch (error) {
        call.signal?.throwIfAborted();
        const kind = getProviderErrorKind(error);
        if (!kind || !(error instanceof Error)) throw error;
        const released =
          kind === "QuotaExceeded" ||
          kind === "RateLimited" ||
          kind === "BillingError" ||
          kind === "BudgetCapReached";
        return {
          status: released ? "released" : "recorded",
          outcome: { ok: false, kind, message: error.message },
        };
      }
    });

    const outcome = outcomeSchema.parse(rawOutcome);
    if ("needs_reconciliation" in outcome) {
      throw new NeedsReconciliation(
        "The previous provider call was interrupted. Its spend remains reserved pending reconciliation.",
      );
    }
    if (!outcome.ok) throw new providerErrors[outcome.kind](outcome.message);
    // The checkpoint already contains the validated output of execute.
    return outcome.value as T;
  } finally {
    releaseSlot?.();
  }
}
