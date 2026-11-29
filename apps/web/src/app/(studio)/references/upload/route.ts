import { randomUUID } from "node:crypto";
import { providerIdSchema } from "@ipig/core";
import { createQueuedReference } from "@ipig/db/reference-queries";
import { createStorage, objectKey } from "@ipig/db/storage";
import sharp from "sharp";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../../../../brand/selection";
import { withReferenceQueue } from "../server";
import { referenceFileError, type uploadErrorSchema } from "../upload-file";

const requestSchema = z.object({ brandId: z.uuid(), provider: providerIdSchema, file: z.file() });
const imageFormats = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" };

function failure(error: z.infer<typeof uploadErrorSchema>, status = 400) {
  return Response.json({ error }, { status });
}

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const parsed = requestSchema.safeParse({
    brandId: form?.get("brandId"),
    provider: form?.get("provider"),
    file: form?.get("file"),
  });
  if (!parsed.success) return failure("invalidImage");
  const { brandId, provider, file } = parsed.data;
  if (brandId !== (await getSelectedBrandId())) return failure("wrongBrand", 409);
  const fileError = referenceFileError(file);
  if (fileError) return failure(fileError, fileError === "size" ? 413 : 400);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const expected = imageFormats[file.type as keyof typeof imageFormats];
  const metadata = await sharp(bytes)
    .metadata()
    .catch(() => null);
  if (!metadata || metadata.format !== expected) return failure("invalidImage");

  const id = randomUUID();
  const storage = createStorage(brandId);
  try {
    const image = await storage.putImage({
      key: objectKey(brandId, "references", id, `image.${expected}`),
      bytes,
      contentType: file.type,
    });
    try {
      await withReferenceQueue((boss) =>
        withDatabase((db) =>
          createQueuedReference(db, boss, {
            id,
            brandId,
            fileName: file.name,
            image,
            provider,
          }),
        ),
      );
    } catch (error) {
      await Promise.allSettled([storage.delete(image.key), storage.delete(image.thumbnail.key)]);
      throw error;
    }
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    console.error("Could not upload reference", error);
    return failure("uploadFailed", 500);
  } finally {
    storage.close();
  }
}
