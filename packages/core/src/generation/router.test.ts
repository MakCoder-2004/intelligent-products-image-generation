import { describe, expect, it } from "vitest";
import { decide } from "../index.ts";
import type { ProviderDecision, ProviderError, ProviderEvent, ProviderState } from "../index.ts";

const state: ProviderState = {
  batchProvider: "openai",
  fallbackProvider: "codex",
  budgets: {
    openai: { spentMicros: 8, capMicros: 10, estimatedCallCostMicros: 2 },
    codex: { spentMicros: 2, capMicros: 5, estimatedCallCostMicros: 3 },
  },
  maxRetries: 2,
  baseDelayMs: 100,
};

const beforeCall = { type: "beforeCall" } as const;

function failure(
  error: ProviderError,
  retriesUsed = 0,
  provider: ProviderState["batchProvider"] = "openai",
): ProviderEvent {
  return { type: "failure", provider, error, retriesUsed };
}

function withCosts(primaryCost: number, fallbackCost: number): ProviderState {
  return {
    ...state,
    budgets: {
      openai: { spentMicros: 8, capMicros: 10, estimatedCallCostMicros: primaryCost },
      codex: { spentMicros: 2, capMicros: 5, estimatedCallCostMicros: fallbackCost },
    },
  };
}

describe("decide", () => {
  it.each<{
    name: string;
    current: ProviderState;
    event: ProviderEvent;
    action: ProviderDecision["action"];
    provider: ProviderDecision["provider"];
    reason: string;
  }>([
    {
      name: "exact remaining budget",
      current: state,
      event: beforeCall,
      action: "call",
      provider: "openai",
      reason: "within_budget",
    },
    {
      name: "primary estimate over cap",
      current: withCosts(3, 3),
      event: beforeCall,
      action: "fallback",
      provider: "codex",
      reason: "cost_over_cap",
    },
    {
      name: "both estimates over cap",
      current: withCosts(3, 4),
      event: beforeCall,
      action: "stop",
      provider: "codex",
      reason: "cost_over_cap",
    },
    {
      name: "retry estimate over cap",
      current: withCosts(3, 3),
      event: failure("Transient"),
      action: "fallback",
      provider: "codex",
      reason: "cost_over_cap",
    },
    {
      name: "fallback retry estimate over cap",
      current: withCosts(2, 4),
      event: failure("RateLimited", 0, "codex"),
      action: "stop",
      provider: "codex",
      reason: "cost_over_cap",
    },
    {
      name: "fallback estimate over cap after primary retries are exhausted",
      current: withCosts(2, 4),
      event: failure("Transient", 2),
      action: "stop",
      provider: "codex",
      reason: "Transient retries exhausted. codex cost_over_cap",
    },
    {
      name: "fallback not enabled",
      current: { ...withCosts(3, 3), fallbackProvider: undefined },
      event: beforeCall,
      action: "stop",
      provider: "openai",
      reason: "cost_over_cap",
    },
    {
      name: "missing fallback budget",
      current: { ...state, budgets: {} },
      event: beforeCall,
      action: "stop",
      provider: "codex",
      reason: "provider_unavailable",
    },
    {
      name: "invalid output",
      current: state,
      event: failure("InvalidOutput"),
      action: "stop",
      provider: "openai",
      reason: "InvalidOutput",
    },
  ])("guards each attempt when $name", ({ current, event, action, provider, reason }) => {
    const result = decide(current, event);
    expect(result).toMatchObject({ action, provider });
    expect(result.reason).toContain(reason);
    expect(result.batchSwitch).toBeUndefined();
    if (result.action !== "stop") {
      const budget = current.budgets[result.provider];
      if (!budget) throw new Error("A call requires a budget");
      expect(budget.spentMicros + budget.estimatedCallCostMicros).toBeLessThanOrEqual(
        budget.capMicros,
      );
    }
  });

  it("switches at the primary cap and uses the new provider on subsequent variants", () => {
    const current = {
      ...state,
      budgets: {
        ...state.budgets,
        openai: { spentMicros: 10, capMicros: 10, estimatedCallCostMicros: 1 },
      },
    };
    const result = decide(current, beforeCall);
    expect(result).toEqual({
      action: "switch",
      provider: "codex",
      reason: "budget_cap",
      batchSwitch: { from: "openai", to: "codex", reason: "budget_cap" },
    });
    expect(decide({ ...current, batchProvider: "codex" }, beforeCall)).toMatchObject({
      action: "call",
      provider: "codex",
    });
  });

  it.each(["QuotaExceeded", "BillingError"] as const)(
    "records a persistent switch on %s",
    (error) => {
      const result = decide(state, failure(error));
      expect(result).toEqual({
        action: "switch",
        provider: "codex",
        reason: error,
        disableProvider: "openai",
        batchSwitch: { from: "openai", to: "codex", reason: error },
      });
      const next = { ...state, batchProvider: result.batchSwitch?.to ?? state.batchProvider };
      expect(decide(next, beforeCall)).toMatchObject({ action: "call", provider: "codex" });
      expect(decide(next, { type: "beforeCall", provider: "openai" }).action).toBe("stop");

      const capped = decide(withCosts(2, 4), failure(error));
      expect(capped).toMatchObject({
        action: "stop",
        provider: "codex",
        disableProvider: "openai",
        batchSwitch: result.batchSwitch,
      });
      expect(capped.reason).toContain("cost_over_cap");
    },
  );

  it.each(["Transient", "RateLimited"] as const)(
    "backs off for %s and falls back only for the current variant",
    (error) => {
      expect(decide(state, failure(error, 0))).toEqual({
        action: "retry",
        provider: "openai",
        reason: error,
        delayMs: 100,
      });
      expect(decide(state, failure(error, 1))).toEqual({
        action: "retry",
        provider: "openai",
        reason: error,
        delayMs: 200,
      });
      expect(decide(state, failure(error, 2))).toEqual({
        action: "fallback",
        provider: "codex",
        reason: `${error} retries exhausted`,
      });
      expect(decide(state, { type: "beforeCall", provider: "codex" })).toMatchObject({
        action: "call",
        provider: "codex",
      });
      expect(decide(state, failure(error, 2, "codex"))).toMatchObject({
        action: "stop",
        provider: "codex",
      });
      expect(decide(state, beforeCall)).toMatchObject({ action: "call", provider: "openai" });
    },
  );

  it("disables a failing fallback for the rest of the batch without rerouting to the original provider", () => {
    const result = decide(state, failure("BillingError", 0, "codex"));
    expect(result).toEqual({
      action: "stop",
      provider: "codex",
      reason: "BillingError",
      disableProvider: "codex",
    });
    const disabled = { ...state, disabledProviders: ["codex"] } satisfies ProviderState;
    expect(decide(disabled, failure("Transient", 2)).action).toBe("stop");
    expect(decide(disabled, beforeCall)).toMatchObject({ action: "call", provider: "openai" });
  });

  it("rejects an invalid estimate before issuing a decision", () => {
    expect(() => decide(withCosts(-1, 3), beforeCall)).toThrow();
  });
});
