import { providerIdSchema } from "@ipig/core";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../../../../brand/selection";
import { getAnalysisProducer } from "../analysis-queue";
import { InvalidProductPhoto, uploadProduct } from "../product-upload";
import { maxProductPhotoBytes } from "../upload-limits";

const uploadSchema = z.object({
  brandId: z.uuid(),
  productId: z.uuid(),
  provider: providerIdSchema,
  photo: z.file().min(1).max(maxProductPhotoBytes),
});

export async function POST(request: Request) {
  const contentLength = Number(request.headers.get("content-length"));
  if (contentLength > maxProductPhotoBytes + 64 * 1024) {
    return Response.json({ error: "invalidPhoto" }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const parsed = uploadSchema.safeParse(form && Object.fromEntries(form));
  if (!parsed.success) return Response.json({ error: "invalidPhoto" }, { status: 400 });
  const { brandId, productId, provider, photo } = parsed.data;
  const filename = z.string().min(1).max(255).safeParse(photo.name);
  if (!filename.success) return Response.json({ error: "invalidPhoto" }, { status: 400 });
  try {
    if (brandId !== (await getSelectedBrandId())) {
      return Response.json({ error: "brandChanged" }, { status: 409 });
    }
    const boss = await getAnalysisProducer();
    const bytes = new Uint8Array(await photo.arrayBuffer());
    await withDatabase((db) =>
      uploadProduct(db, boss, { brandId, productId, provider, filename: filename.data, bytes }),
    );
    return Response.json({ productId }, { status: 201 });
  } catch (error) {
    if (error instanceof InvalidProductPhoto) {
      return Response.json({ error: "invalidPhoto" }, { status: 400 });
    }
    console.error("Product upload failed:", error);
    return Response.json({ error: "uploadFailed" }, { status: 500 });
  }
}
