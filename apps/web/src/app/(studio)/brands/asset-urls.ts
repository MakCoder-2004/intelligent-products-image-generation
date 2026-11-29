import type { schema } from "@ipig/db";
import { createStorage } from "@ipig/db/storage";

export type BrandAsset = { name: string; url: string };

export async function getBrandAssetUrls(brand: typeof schema.brands.$inferSelect) {
  if (!brand.logo && !brand.fonts.length) return { logo: null, fonts: [] };

  const storage = createStorage(brand.id);
  const sign = async ({ key }: { key: string }): Promise<BrandAsset> => ({
    name: key.split("/").at(-1) ?? key,
    url: await storage.signedUrl(key),
  });

  try {
    const [logo, fonts] = await Promise.all([
      brand.logo ? sign(brand.logo) : null,
      Promise.all(
        brand.fonts.map(async (font) => ({ ...(await sign(font)), family: font.family })),
      ),
    ]);
    return { logo, fonts };
  } finally {
    storage.close();
  }
}
