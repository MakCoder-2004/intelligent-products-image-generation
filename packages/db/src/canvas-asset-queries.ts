import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "./index.ts";
import { brands, elementAssets } from "./schema.ts";

export function listCanvasStickers(db: Database, brandId: string) {
  return db
    .select({ name: elementAssets.name, file: elementAssets.file })
    .from(elementAssets)
    .where(and(eq(elementAssets.brandId, brandId), eq(elementAssets.kind, "sticker")))
    .orderBy(desc(elementAssets.createdAt));
}

export async function addCanvasSticker(
  db: Database,
  brandId: string,
  name: string,
  file: typeof elementAssets.$inferInsert.file,
) {
  return db.transaction(async (tx) => {
    const [brand] = await tx
      .select({ id: brands.id })
      .from(brands)
      .where(and(eq(brands.id, brandId), isNull(brands.archivedAt)))
      .for("update");
    if (!brand) return;
    const [asset] = await tx
      .insert(elementAssets)
      .values({ brandId, kind: "sticker", name, file })
      .returning({ name: elementAssets.name, file: elementAssets.file });
    return asset;
  });
}

export async function hasCanvasSticker(db: Database, brandId: string, key: string) {
  const [asset] = await db
    .select({ id: elementAssets.id })
    .from(elementAssets)
    .where(
      and(
        eq(elementAssets.brandId, brandId),
        eq(elementAssets.kind, "sticker"),
        sql`${elementAssets.file}->>'key' = ${key}`,
      ),
    )
    .limit(1);
  return Boolean(asset);
}
