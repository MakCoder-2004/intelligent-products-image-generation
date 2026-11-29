import { expect, it } from "vitest";
import { variantCostByProvider } from "./budget.ts";

it("charges image and QC together when they share a provider, and separately otherwise", () => {
  expect(variantCostByProvider("openai", "openai", 100_000, 20_000)).toEqual([
    ["openai", 120_000],
  ]);
  expect(variantCostByProvider("codex", "openai", 0, 20_000)).toEqual([
    ["codex", 0],
    ["openai", 20_000],
  ]);
});
