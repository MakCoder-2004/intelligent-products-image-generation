import { describe, expect, it } from "vitest";
import { fitsBudget, summarizeBudget, usdToMicros } from "./ledger.ts";

describe("provider budget", () => {
  it("adds reservations to spend for enforcement and allows exactly the remaining balance", () => {
    const total = summarizeBudget(usdToMicros("0.1"), usdToMicros("0.2"), usdToMicros("0.35"));
    expect(total).toMatchObject({
      spentMicros: 100_000,
      reservedMicros: 200_000,
      capMicros: 350_000,
    });
    expect(fitsBudget(total, 50_000)).toBe(true);
    expect(fitsBudget(total, 50_001)).toBe(false);
  });

  it("warns starting at 80% and reports a reached cap separately", () => {
    expect(summarizeBudget(79, 0, 100)).toMatchObject({ warning: false, reached: false });
    expect(summarizeBudget(79, 1, 100)).toMatchObject({ warning: true, reached: false });
    expect(summarizeBudget(100, 0, 100)).toMatchObject({ warning: false, reached: true });
    expect(fitsBudget(summarizeBudget(0, 0, 0), 1)).toBe(false);
    expect(fitsBudget(summarizeBudget(100, 0, null), 1)).toBe(true);
  });
});
