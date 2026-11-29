import type { Database } from "@ipig/db";
import { dispatchSpend, reserveSpend, settleSpend, type SpendCall } from "@ipig/db/ledger";
import { z } from "zod";
import {
  BillingError,
  BudgetCapReached,
  getProviderErrorKind,
  InvalidOutput,
  providerErrorKindSchema,
  providerErrors,
  type ProviderCallContext,
} from "./types.ts";

export const spendFailureSchema = z.object({
  ok: z.literal(false),
  kind: providerErrorKindSchema,
  message: z.string(),
});
const outcomeSchema = z.discriminatedUnion("ok", [
  spendFailureSchema,
  z.object({ ok: z.literal(true), value: z.json() }),
]);

function spendRefusal(reason: "cap" | "disabled") {
  return reason === "cap"
    ? new BudgetCapReached("The call would exceed the provider budget cap")
    : new BillingError("The selected provider is disabled");
}

// Execute returns the validated provider result. Generated images go to object storage; persist their keys.
export async function withSpend<T>(
  db: Database,
  call: SpendCall & {
    signal?: AbortSignal;
    acquireSlot?: () => Promise<() => void>;
    execute: (
      context: ProviderCallContext & { model: string; estimatedCostUsd: string },
    ) => Promise<T>;
  },
): Promise<T> {
  call.signal?.throwIfAborted();
  const reservation = await reserveSpend(db, call);
  if (typeof reservation === "string") throw spendRefusal(reservation);

  const releaseSlot = reservation.status === "reserved" ? await call.acquireSlot?.() : undefined;
  try {
    const dispatch = await dispatchSpend(db, reservation, call.signal);
    if (dispatch) throw spendRefusal(dispatch);

    const rawOutcome = await settleSpend(db, reservation.id, async (entry) => {
      call.signal?.throwIfAborted();
      try {
        // Real adapters (#81) must honor this key so a dispatched request can be safely replayed.
        const value = await call.execute({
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
    if (!outcome.ok) throw new providerErrors[outcome.kind](outcome.message);
    // The checkpoint already contains the validated output of execute.
    return outcome.value as T;
  } finally {
    releaseSlot?.();
  }
}
