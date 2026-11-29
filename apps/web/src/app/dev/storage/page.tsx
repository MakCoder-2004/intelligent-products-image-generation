import { createStorage, objectKey, thumbnailKey } from "@ipig/db/storage";
import { notFound, redirect } from "next/navigation";
import { randomUUID } from "node:crypto";

const route = "/dev/storage";
const devBrandId = "f48aacec-cc0e-4c46-9ab6-e24f9667eab4";
const uploadIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function uploadKey(uploadId: string) {
  return objectKey(devBrandId, "dev-storage", uploadId, "original");
}

async function uploadImage(formData: FormData) {
  "use server";

  if (process.env.NODE_ENV !== "development") notFound();

  const file = formData.get("image");
  if (!(file instanceof File) || file.size === 0 || !file.type.startsWith("image/")) {
    redirect(`${route}?error=file`);
  }

  const uploadId = randomUUID();
  const storage = createStorage(devBrandId);
  try {
    await storage.putImage({
      key: uploadKey(uploadId),
      bytes: new Uint8Array(await file.arrayBuffer()),
      contentType: file.type,
    });
  } catch {
    redirect(`${route}?error=upload`);
  } finally {
    storage.close();
  }
  redirect(`${route}?id=${uploadId}`);
}

export default async function StoragePage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string | string[]; error?: string | string[] }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();

  const { id, error } = await searchParams;
  let previewUrl: string | undefined;
  if (typeof id === "string" && uploadIdPattern.test(id)) {
    const storage = createStorage(devBrandId);
    try {
      previewUrl = await storage.signedUrl(thumbnailKey(uploadKey(id)));
    } finally {
      storage.close();
    }
  }

  return (
    <main>
      <h1>Storage check</h1>
      <form action={uploadImage}>
        <label htmlFor="image">Image (under 1 MB)</label>{" "}
        <input id="image" name="image" type="file" accept="image/*" required />{" "}
        <button type="submit">Upload</button>
      </form>
      {error === "file" && <p role="alert">Choose an image to upload.</p>}
      {error === "upload" && <p role="alert">Could not upload the image.</p>}
      {previewUrl && <img src={previewUrl} alt="Uploaded image thumbnail" />}
    </main>
  );
}
