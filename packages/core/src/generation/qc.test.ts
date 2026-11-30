import { describe, expect, it } from "vitest";
import { composeQcPrompt, composeQcRetryPrompt, hasQcMismatch, qcResultSchema } from "./qc.ts";
import { afterVariantQc } from "./regeneration.ts";
import { decide } from "./router.ts";
import type { ProviderState } from "./types.ts";

const pass = { status: "pass", reason: "Visible details are consistent." } as const;
const clean = {
  passed: true,
  fidelity: {
    geometry: pass,
    stones: pass,
    setting: pass,
    chain: pass,
    metalColor: pass,
    stoneColors: pass,
    placement: pass,
    scale: pass,
  },
  scene: { artifacts: pass, unwantedMarks: pass, brandColors: pass },
  reasons: [],
};

describe("variant QC", () => {
  it("accepts a pass and keeps fidelity and scene colour failures separate", () => {
    expect(qcResultSchema.parse(clean)).toEqual(clean);
    const metalColor = { status: "fail", reason: "The yellow gold became silver." };
    const brandColors = { status: "fail", reason: "The eligible paper surface stayed white." };
    const result = {
      ...clean,
      passed: false,
      fidelity: { ...clean.fidelity, metalColor },
      scene: { ...clean.scene, brandColors },
      reasons: [metalColor.reason, brandColors.reason],
    };
    expect(qcResultSchema.parse(result)).toEqual(result);
    expect(qcResultSchema.safeParse({ ...result, passed: true }).success).toBe(false);
    expect(qcResultSchema.safeParse({ ...result, reasons: [] }).success).toBe(false);
  });

  it("requires observable reasons for uncertainty and a summary", () => {
    const setting = { status: "uncertain", reason: "The prongs are hidden in the source." };
    const result = {
      ...clean,
      fidelity: { ...clean.fidelity, setting },
      reasons: [setting.reason],
    };
    expect(qcResultSchema.parse(result).fidelity.setting).toEqual(setting);
    expect(qcResultSchema.safeParse({ ...result, reasons: [] }).success).toBe(false);
    expect(
      qcResultSchema.safeParse({
        ...result,
        fidelity: { ...result.fidelity, setting: { ...setting, reason: "" } },
      }).success,
    ).toBe(false);
  });

  it("adds only the actionable failed checks to the existing generation prompt", () => {
    const original = "Keep the source jewelry unchanged and recolor the existing board to #C2306F.";
    const fail = { status: "fail", reason: "Raw QC note" } as const;
    const uncertain = { status: "uncertain", reason: "The setting is hidden." } as const;
    const qc = {
      ...clean,
      passed: false,
      fidelity: { ...clean.fidelity, geometry: fail, chain: fail, setting: uncertain },
      scene: { ...clean.scene, brandColors: fail },
      reasons: [fail.reason, uncertain.reason],
    };
    const retry = composeQcRetryPrompt(original, qc);
    expect(retry.startsWith(original)).toBe(true);
    expect(retry).toContain("number of link rows");
    expect(retry).toContain("visible length and arrangement of any clasp or extension");
    expect(retry).toContain("assigned hex as the visible base color");
    expect(retry.match(/number of link rows/g)).toHaveLength(1);
    expect(retry).not.toContain(fail.reason);
    expect(retry).not.toContain(uncertain.reason);
    expect(retry).not.toContain("setting construction");
    expect(composeQcRetryPrompt(retry, qc)).toBe(retry);
    expect(composeQcRetryPrompt(original, clean)).toBe(original);
    const uncertaintyOnly = {
      ...clean,
      passed: false,
      fidelity: { ...clean.fidelity, setting: uncertain },
      reasons: [uncertain.reason],
    };
    expect(hasQcMismatch(qc)).toBe(true);
    expect(hasQcMismatch(uncertaintyOnly)).toBe(false);
    expect(composeQcRetryPrompt(original, uncertaintyOnly)).toBe(original);
  });

  it("uses the supplied variant's own product, uncertainty and brand application when context is swapped", () => {
    const ring = {
      product: {
        id: "ring",
        confirmedCategory: "ring",
        description: "Gold solitaire",
        uncertainties: ["Prongs hidden"],
      },
      promptSnapshot: "Use paper in #142627 and keep the gold solitaire unchanged.",
    };
    const brooch = {
      product: {
        id: "brooch",
        confirmedCategory: "brooch",
        description: "Silver fan",
        uncertainties: ["Clasp hidden"],
      },
      promptSnapshot: "Use fabric in #e5ae8d and keep the silver fan unchanged.",
    };
    expect(composeQcPrompt(ring)).toContain("Prongs hidden");
    expect(composeQcPrompt(ring)).toContain(ring.promptSnapshot);
    const qc = composeQcPrompt(brooch);
    expect(qc).toContain("Silver fan");
    expect(qc).toContain("Clasp hidden");
    expect(qc).toContain(brooch.promptSnapshot);
    expect(qc).toContain("Product and skin colors outside the brand palette are valid");
    expect(qc).not.toMatch(/Prongs hidden|Gold solitaire|#142627/);
  });
});

it.each([
  [true, false, "review"],
  [true, true, "review"],
  [false, false, "regenerate"],
  [false, true, "flagged"],
] as const)("routes QC passed=%s and regenerated=%s to %s", (passed, regenerated, action) => {
  expect(afterVariantQc(passed, regenerated)).toBe(action);
});

it("routes the next sibling to Codex after applying the batch switch", () => {
  const budget = { capMicros: 100, spentMicros: 0, estimatedCallCostMicros: 1 };
  const state: ProviderState = {
    batchProvider: "openai",
    fallbackProvider: "codex",
    budgets: { openai: budget, codex: budget },
    maxRetries: 2,
    baseDelayMs: 2000,
  };
  const result = decide(state, {
    type: "failure",
    provider: "openai",
    error: "QuotaExceeded",
    retriesUsed: 0,
  });
  expect(result.batchSwitch).toEqual({ from: "openai", to: "codex", reason: "QuotaExceeded" });
  expect(result.disableProvider).toBe("openai");
  expect(
    decide(
      {
        ...state,
        batchProvider: result.batchSwitch!.to,
        disabledProviders: [result.disableProvider!],
      },
      {
        type: "beforeCall",
      },
    ),
  ).toMatchObject({ action: "call", provider: "codex" });
});
