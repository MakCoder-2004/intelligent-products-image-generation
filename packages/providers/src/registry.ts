import { envSchema, type ProviderId } from "@ipig/core";
import { getProviderSetting, type Database } from "@ipig/db";
import { createCodexProvider } from "./codex.ts";
import { codexConfig } from "./codex-process.ts";
import { createFakeProvider, fakeScenarioSchema, type FakeVisionFixture } from "./fake.ts";
import { createOpenAIProvider, openAISettingsSchema } from "./openai.ts";
import { BillingError, type ProviderAdapter, type ProviderSettings } from "./types.ts";
import type { ProductBox } from "./locate-product.ts";

export async function loadProviderSettings(
  db: Database,
  id: ProviderId,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ProviderSettings> {
  const row = await getProviderSetting(db, id);
  if (envSchema.shape.PROVIDER_MODE.parse(env.PROVIDER_MODE) !== "fake") {
    if (id === "codex") {
      return {
        id,
        enabled: row?.enabled ?? true,
        imageModel: "gpt-image-2",
        visionModel: env.CODEX_VISION_MODEL?.trim() || row?.visionModel || "gpt-6.1-terra",
        estimatedImageCostUsd: "0.000000",
        estimatedVisionCostUsd: "0.000000",
        concurrencyLimit: codexConfig(env).CODEX_CONCURRENCY ?? 1,
      };
    }
    const config = openAISettingsSchema.parse(env);
    return {
      id,
      enabled: row?.enabled ?? true,
      imageModel: config.OPENAI_IMAGE_MODEL ?? row?.imageModel ?? "gpt-image-2.6-sunburst",
      visionModel: config.OPENAI_VISION_MODEL ?? row?.visionModel ?? "gpt-6.1-terra",
      estimatedImageCostUsd: config.OPENAI_IMAGE_COST_USD ?? row?.estimatedImageCostUsd ?? "0.189000",
      estimatedVisionCostUsd: config.OPENAI_VISION_COST_USD ?? row?.estimatedVisionCostUsd ?? "0.006000",
      concurrencyLimit: row?.concurrencyLimit ?? 1,
    };
  }
  return {
    id,
    enabled: row?.enabled ?? true,
    imageModel: row?.imageModel ?? `fake-${id}-image`,
    visionModel: row?.visionModel ?? `fake-${id}-vision`,
    estimatedImageCostUsd:
      row?.estimatedImageCostUsd ?? (id === "openai" ? "0.100000" : "0.000000"),
    estimatedVisionCostUsd:
      row?.estimatedVisionCostUsd ?? (id === "openai" ? "0.020000" : "0.000000"),
    concurrencyLimit: row?.concurrencyLimit ?? 1,
  };
}

export function createProviderRegistry(
  env: NodeJS.ProcessEnv = process.env,
  fixture?: FakeVisionFixture,
  productBoxFixture?: ProductBox,
) {
  const { PROVIDER_MODE } = envSchema.pick({ PROVIDER_MODE: true }).parse(env);
  const scenario = PROVIDER_MODE === "fake" ? env.FAKE_PROVIDER_SCENARIO ?? "ok" : undefined;
  if (scenario !== undefined) fakeScenarioSchema.parse(scenario);
  const active = { openai: new Set<Promise<void>>(), codex: new Set<Promise<void>>() };
  const adapters = new Map<ProviderId, { key: string; adapter: ProviderAdapter }>();

  return {
    async acquireSlot(settings: ProviderSettings, signal?: AbortSignal) {
      const pending = active[settings.id];
      while (pending.size >= Math.max(1, settings.concurrencyLimit)) {
        await Promise.race(pending);
      }
      signal?.throwIfAborted();
      let resolve!: () => void;
      const promise = new Promise<void>((release) => {
        resolve = release;
      });
      pending.add(promise);
      return () => {
        pending.delete(promise);
        resolve();
      };
    },
    getAdapter(settings: ProviderSettings) {
      if (PROVIDER_MODE !== "fake" && PROVIDER_MODE !== "real" && PROVIDER_MODE !== settings.id) {
        throw new BillingError("The selected provider is disabled in this mode");
      }
      const key = JSON.stringify(settings);
      let entry = adapters.get(settings.id);
      if (entry?.key !== key) {
        const adapter = scenario !== undefined
          ? createFakeProvider(settings, scenario, fixture, productBoxFixture)
          : settings.id === "openai"
            ? createOpenAIProvider(settings, env)
            : createCodexProvider(settings, env);
        entry = { key, adapter };
        adapters.set(settings.id, entry);
      }
      return entry.adapter;
    },
  };
}
