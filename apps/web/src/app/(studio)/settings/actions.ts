"use server";

import { saveStudioProviderPreferences } from "@ipig/db";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { withDatabase } from "../../../brand/selection";
import { modelPreferences, studioProviders } from "./preferences";

const modelsSchema = z.object({
  visionModel: z.string().min(1).max(128),
  imageModel: z.string().min(1).max(128),
});
const settingsSchema = z.object({
  primary: z.enum(studioProviders),
  codex: modelsSchema,
  openai: modelsSchema,
});

export type SettingsState = { status: "saved" | "invalid" };

export async function saveSettings(
  _previous: SettingsState | null,
  form: FormData,
): Promise<SettingsState> {
  const selected = (provider: (typeof studioProviders)[number]) => ({
    visionModel: form.get(provider + "-vision"),
    imageModel: form.get(provider + "-image"),
  });
  const settings = settingsSchema.safeParse({
    primary: form.get("primary"),
    codex: selected("codex"),
    openai: selected("openai"),
  });
  if (!settings.success) return { status: "invalid" };
  const { primary, ...models } = settings.data;
  const saved = await withDatabase(async (db) => {
    for (const provider of studioProviders) {
      const { textOptions, imageOptions } = await modelPreferences(db, provider);
      if (
        !textOptions.includes(models[provider].visionModel) ||
        !imageOptions.includes(models[provider].imageModel)
      ) {
        return false;
      }
    }
    await saveStudioProviderPreferences(db, primary, models);
    return true;
  });
  if (!saved) return { status: "invalid" };
  for (const path of ["/", "/settings", "/products", "/references", "/batches/new"])
    revalidatePath(path);
  return { status: "saved" };
}
