import { envSchema } from "@ipig/core";
import { getStudioPrimaryProvider, type Database } from "@ipig/db";

export function studioProviderMode() {
  return envSchema.shape.PROVIDER_MODE.parse(process.env.PROVIDER_MODE);
}

export function preferredStudioProvider(db: Database) {
  const mode = studioProviderMode();
  const codexByDefault =
    mode === "codex" || (mode === "real" && !process.env.OPENAI_API_KEY?.trim());
  return getStudioPrimaryProvider(db, codexByDefault ? "codex" : "openai");
}

export function effectiveStudioProvider(db: Database) {
  const mode = studioProviderMode();
  if (mode === "codex" || mode === "openai") return Promise.resolve(mode);
  return preferredStudioProvider(db);
}
