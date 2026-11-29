import type { Database } from "@ipig/db";
import { getProviderBudget, usdToMicros } from "@ipig/db/ledger";
import { loadProviderSettings } from "../../../../../../packages/providers/src/registry.ts";

export async function getBatchProviderOptions(db: Database) {
  async function read(id: "openai" | "codex") {
    const settings = await loadProviderSettings(db, id);
    const { capMicros, spentMicros, reservedMicros } = await getProviderBudget(db, id);
    return {
      enabled: settings.enabled,
      concurrency: settings.concurrencyLimit,
      imageMicros: usdToMicros(settings.estimatedImageCostUsd),
      qcMicros: usdToMicros(settings.estimatedVisionCostUsd),
      capMicros,
      remainingMicros:
        capMicros === null ? null : Math.max(0, capMicros - spentMicros - reservedMicros),
    };
  }

  return { openai: await read("openai"), codex: await read("codex") };
}

export type BatchProviderOptions = Awaited<ReturnType<typeof getBatchProviderOptions>>;
