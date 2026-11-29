import type { Env } from "@ipig/core";

export const providerNames = {
  fake: "Fake",
  openai: "OpenAI",
  codex: "Codex",
} satisfies Record<Env["PROVIDER_MODE"], string>;
