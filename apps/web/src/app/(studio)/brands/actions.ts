"use server";

import {
  addBrandFont,
  archiveBrand,
  createBrand,
  getBrand,
  saveBrandLogo,
  updateBrandProfile,
} from "@ipig/db";
import { createStorage, objectKey } from "@ipig/db/storage";
import { refresh, revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { brandCookie, withDatabase, writeBrandCookie } from "../../../brand/selection";
import { hexColor, paletteSlots, splitLines } from "../../../brand/profile";
import { assetKindSchema, readBrandAsset } from "./asset-files";
import { websiteLogoSchema } from "./website-import-types";

const lines = z
  .string()
  .max(10000)
  .transform(splitLines)
  .pipe(z.array(z.string().max(250)).max(30));
const brandSchema = z.object({
  name: z.string().trim().min(1).max(100),
  palette: z.partialRecord(
    z.enum(paletteSlots),
    z
      .string()
      .regex(hexColor)
      .transform((color) => color.toUpperCase()),
  ),
  moodWords: lines,
  doRules: lines,
  dontRules: lines,
});

type State = "idle" | "saved" | "invalid" | "unavailable" | "failed";

export async function saveBrand(id: string | null, _state: State, form: FormData): Promise<State> {
  if (id !== null && !z.uuid().safeParse(id).success) return "invalid";
  const palette = Object.fromEntries(
    paletteSlots.flatMap((slot) => {
      const field = form.get(slot);
      return typeof field === "string" && !field.trim()
        ? []
        : [[slot, typeof field === "string" ? field.trim() : field]];
    }),
  );
  const result = brandSchema.safeParse({
    name: form.get("name"),
    palette,
    moodWords: form.get("moodWords"),
    doRules: form.get("doRules"),
    dontRules: form.get("dontRules"),
  });
  if (!result.success) return "invalid";

  const inputLogo = id === null ? form.get("websiteLogo") : null;
  const logoValue = inputLogo === null ? undefined : websiteLogoSchema.safeParse(inputLogo);
  if (logoValue && !logoValue.success) return "invalid";
  const logo = logoValue?.success
    ? await readBrandAsset("logo", new File([new Uint8Array(Buffer.from(logoValue.data, "base64"))], "website-logo.png", { type: "image/png" }))
    : undefined;
  if (logoValue?.success && !logo) return "invalid";

  let saved;
  try {
    saved =
      id === null
        ? await createBrandWithLogo(result.data, logo)
        : await withDatabase((db) => updateBrandProfile(db, id, result.data));
  } catch {
    return "failed";
  }
  if (!saved) return "unavailable";
  if (id === null) {
    await writeBrandCookie(saved.id);
    redirect(`/brands?brand=${saved.id}`);
  }
  refresh();
  return "saved";
}

async function createBrandWithLogo(
  profile: z.output<typeof brandSchema>,
  logo?: Awaited<ReturnType<typeof readBrandAsset>>,
) {
  if (!logo) return withDatabase((db) => createBrand(db, profile));
  const id = randomUUID();
  const storage = createStorage(id);
  const key = objectKey(id, "brand-assets", randomUUID(), logo.name);
  try {
    const stored = await storage.put(key, logo.bytes, logo.contentType);
    return await withDatabase((db) => createBrand(db, { ...profile, id, logo: stored }));
  } catch (error) {
    const absent = await withDatabase((db) => getBrand(db, id)).then((row) => !row).catch(() => false);
    if (absent) await storage.delete(key).catch((cleanup: unknown) => console.error("Website logo cleanup failed", cleanup));
    throw error;
  } finally {
    storage.close();
  }
}

export async function archiveBrandAction(id: string): Promise<State> {
  if (!z.uuid().safeParse(id).success) return "invalid";
  let archived;
  try {
    archived = await withDatabase((db) => archiveBrand(db, id));
  } catch {
    return "failed";
  }
  if (!archived) return "unavailable";
  const cookieStore = await cookies();
  if (cookieStore.get(brandCookie)?.value === id) cookieStore.delete(brandCookie);
  revalidatePath("/brands");
  redirect("/brands");
}

export async function uploadBrandAsset(
  id: string,
  kind: "font" | "logo",
  _state: State,
  form: FormData,
): Promise<State> {
  if (!z.uuid().safeParse(id).success || !assetKindSchema.safeParse(kind).success) return "invalid";
  const file = await readBrandAsset(kind, form.get("asset"));
  if (!file) return "invalid";

  try {
    const brand = await withDatabase((db) => getBrand(db, id));
    if (!brand || brand.archivedAt) return "unavailable";
    const storage = createStorage(id);
    const key = objectKey(id, "brand-assets", randomUUID(), file.name);
    try {
      const stored = await storage.put(key, file.bytes, file.contentType);
      if (kind === "logo") {
        const saved = await withDatabase((db) => saveBrandLogo(db, id, stored));
        if (!saved) {
          await storage.delete(key);
          return "unavailable";
        }
        if (saved.logo) {
          await storage
            .delete(saved.logo.key)
            .catch((error: unknown) => console.error("Brand logo cleanup failed", error));
        }
      } else if (
        !(await withDatabase((db) => addBrandFont(db, id, { ...stored, family: file.family })))
      ) {
        await storage.delete(key);
        return "unavailable";
      }
    } catch (error) {
      // A lost DB connection can leave the outcome of the write unknown. Keep the fresh
      // object unless we can confirm that no committed brand metadata points to it.
      const latest = await withDatabase((db) => getBrand(db, id)).catch(() => undefined);
      if (latest && latest.logo?.key !== key && !latest.fonts.some((font) => font.key === key)) {
        await storage
          .delete(key)
          .catch((cleanup: unknown) => console.error("Brand upload cleanup failed", cleanup));
      }
      console.error("Brand asset upload failed", error);
      return "failed";
    } finally {
      storage.close();
    }
  } catch {
    return "failed";
  }
  refresh();
  return "saved";
}
