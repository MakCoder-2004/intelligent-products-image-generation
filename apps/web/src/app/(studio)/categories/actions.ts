"use server";

import { listCategories, writeCategoryShotRules } from "@ipig/db";
import { defaultCategories } from "@ipig/db/seed/categories";
import { refresh } from "next/cache";
import { z } from "zod";
import { withDatabase } from "../../../brand/selection";

const text = z.string().trim().min(1).max(120);
const rule = z.object({
  shotType: text,
  bodyPlacement: z
    .string()
    .trim()
    .max(120)
    .transform((value) => value || null),
  props: z
    .string()
    .max(5000)
    .transform((value) =>
      value
        .split(/[,،\n]/)
        .map((prop) => prop.trim())
        .filter(Boolean),
    )
    .pipe(z.array(text).max(30)),
  enabled: z.boolean(),
});
const uniqueRules = z
  .array(rule)
  .min(1)
  .max(30)
  .refine(
    (rules) => new Set(rules.map(({ shotType }) => shotType.toLowerCase())).size === rules.length,
  );

type Result = "idle" | "saved" | "reset" | "invalid" | "unavailable" | "failed";

export async function saveCategoryRules(
  id: string,
  slug: string,
  _state: Result,
  form: FormData,
): Promise<Result> {
  if (!z.uuid().safeParse(id).success) return "invalid";
  const intent = z.enum(["save", "reset"]).safeParse(form.get("intent") ?? "save");
  if (!intent.success) return "invalid";

  const defaults = defaultCategories.find((category) => category.slug === slug);
  if (!defaults) return "unavailable";
  const types = form.getAll("shotType");
  const placements = form.getAll("placement");
  const props = form.getAll("props");
  const enabled = new Set(form.getAll("enabled"));
  const parsed = uniqueRules.safeParse(
    types.map((shotType, index) => ({
      shotType,
      bodyPlacement: placements[index],
      props: props[index],
      enabled: enabled.has(String(index)),
    })),
  );
  if (intent.data === "save" && !parsed.success) return "invalid";

  const rules = intent.data === "reset" ? defaults.rules : parsed.data;
  if (!rules) return "invalid";

  try {
    const saved = await withDatabase(async (db) => {
      const categories = await listCategories(db);
      if (!categories.some((category) => category.id === id && category.slug === slug))
        return false;
      return writeCategoryShotRules(db, id, rules);
    });
    if (!saved) return "unavailable";
  } catch {
    return "failed";
  }
  refresh();
  return intent.data === "reset" ? "reset" : "saved";
}
