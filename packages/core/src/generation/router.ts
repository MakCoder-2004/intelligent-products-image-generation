import { providerEventSchema, providerStateSchema } from "./types.ts";
import type {
  BatchProviderSwitch,
  ProviderDecision,
  ProviderEvent,
  ProviderId,
  ProviderState,
} from "./types.ts";

const maxTimerDelayMs = 2_147_483_647;

function budgetGuard(state: ProviderState, provider: ProviderId) {
  const budget = state.budgets[provider];
  if (!budget || state.disabledProviders?.includes(provider)) return "provider_unavailable";
  if (budget.spentMicros >= budget.capMicros) return "budget_cap";
  if (budget.estimatedCallCostMicros > budget.capMicros - budget.spentMicros)
    return "cost_over_cap";
}

function useFallback(
  state: ProviderState,
  provider: ProviderId,
  reason: string,
  switchReason?: BatchProviderSwitch["reason"],
): ProviderDecision {
  const fallback = state.fallbackProvider;
  if (provider !== state.batchProvider || !fallback || fallback === provider) {
    return { action: "stop", provider, reason };
  }

  const guard = budgetGuard(state, fallback);
  const batchSwitch =
    switchReason && guard !== "provider_unavailable"
      ? { from: provider, to: fallback, reason: switchReason }
      : undefined;
  if (guard) {
    return {
      action: "stop",
      provider: fallback,
      reason: `${reason}. ${fallback} ${guard}`,
      ...(batchSwitch && { batchSwitch }),
    };
  }
  if (batchSwitch) return { action: "switch", provider: fallback, reason, batchSwitch };
  return { action: "fallback", provider: fallback, reason };
}

// Apply batchSwitch and disableProvider to the next state even when this variant stops.
export function decide(inputState: ProviderState, inputEvent: ProviderEvent): ProviderDecision {
  const state = providerStateSchema.parse(inputState);
  const event = providerEventSchema.parse(inputEvent);
  const provider = event.provider ?? state.batchProvider;
  if (provider !== state.batchProvider && provider !== state.fallbackProvider) {
    return { action: "stop", provider, reason: "provider_not_configured_for_route" };
  }

  if (
    event.type === "failure" &&
    (event.error === "QuotaExceeded" || event.error === "BillingError")
  ) {
    return {
      ...useFallback(state, provider, event.error, event.error),
      disableProvider: provider,
    };
  }
  if (event.type === "failure" && event.error === "InvalidOutput") {
    return { action: "stop", provider, reason: event.error };
  }

  const guard = budgetGuard(state, provider);
  if (guard) {
    return useFallback(state, provider, guard, guard === "budget_cap" ? guard : undefined);
  }
  if (event.type === "beforeCall") {
    return { action: "call", provider, reason: "within_budget" };
  }
  if (event.retriesUsed >= state.maxRetries) {
    return useFallback(state, provider, `${event.error} retries exhausted`);
  }

  const delayMs = Math.min(state.baseDelayMs * 2 ** event.retriesUsed, maxTimerDelayMs);
  return { action: "retry", provider, delayMs, reason: event.error };
}
