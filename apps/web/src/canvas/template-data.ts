import { createStorage } from "@ipig/db/storage";
import type { listTemplates } from "@ipig/db/template-queries";

export type TemplateCard = { id: string; name: string; url: string | null };

export async function templateCards(
  brandId: string,
  templates: Awaited<ReturnType<typeof listTemplates>>,
): Promise<TemplateCard[]> {
  const storage = createStorage(brandId);
  try {
    return await Promise.all(
      templates.map(async ({ id, name, previewKey }) => ({
        id,
        name,
        url: previewKey ? await storage.signedUrl(previewKey) : null,
      })),
    );
  } finally {
    storage.close();
  }
}
