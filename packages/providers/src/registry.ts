import { envSchema, type ProviderId } from "@ipig/core";
import { getProviderSetting, type Database } from "@ipig/db";
import { createFakeProvider, fakeScenarioSchema, type FakeVisionFixture } from "./fake.ts";
import type { ProviderAdapter, ProviderSettings } from "./types.ts";

export async function loadProviderSettings(
  db: Database,
  id: ProviderId,
): Promise<ProviderSettings> {
  const row = await getProviderSetting(db, id);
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
) {
  const { PROVIDER_MODE } = envSchema.pick({ PROVIDER_MODE: true }).parse(env);
  if (PROVIDER_MODE !== "fake") {
    throw new Error("The worker requires PROVIDER_MODE=fake until real adapters are available");
  }
  const scenario = env.FAKE_PROVIDER_SCENARIO ?? "ok";
  fakeScenarioSchema.parse(scenario);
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
      const key = JSON.stringify(settings);
      let entry = adapters.get(settings.id);
      if (entry?.key !== key) {
        entry = { key, adapter: createFakeProvider(settings, scenario, fixture) };
        adapters.set(settings.id, entry);
      }
      return entry.adapter;
    },
  };
}
