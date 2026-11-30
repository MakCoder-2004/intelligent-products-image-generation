import type { ProviderId } from "@ipig/core";
import type { Database } from "@ipig/db";
import { loadProviderSettings } from "../../../../../../packages/providers/src/registry.ts";

export const studioProviders = ["codex", "openai"] as const;
const textModels = ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.2-astra"];
const images = {
  codex: ["gpt-image-2"],
  openai: [
    "gpt-image-2.6-sunburst",
    "gpt-image-2.6-flare",
    "gpt-image-2.5-sunburst",
    "gpt-image-2.5-flare",
    "gpt-image-2",
  ],
} satisfies Record<ProviderId, string[]>;

export async function modelPreferences(db: Database, provider: ProviderId) {
  const { visionModel, imageModel } = await loadProviderSettings(db, provider, {
    ...process.env,
    PROVIDER_MODE: "real",
  });
  return {
    visionModel,
    imageModel,
    textOptions: Array.from(new Set([...textModels, visionModel])),
    imageOptions: Array.from(new Set([...images[provider], imageModel])),
  };
}
