import { documentFontKeys, imageKeySchema } from "@ipig/canvas/schema";
import { getBrand } from "@ipig/db";
import { getCanvasDesign } from "@ipig/db/canvas-queries";
import { createStorage } from "@ipig/db/storage";
import { z } from "zod";
import { getCanvasBrand, saveCanvasFont } from "../../../../../canvas/asset-server";
import { withCanvasDatabase } from "../../../../../canvas/server";

export async function GET(request: Request, { params }: { params: Promise<{ designId: string }> }) {
  const id = z.uuid().safeParse((await params).designId);
  const key = imageKeySchema.safeParse(new URL(request.url).searchParams.get("key"));
  if (!id.success || !key.success) return new Response(null, { status: 400 });
  const design = await withCanvasDatabase((db) => getCanvasDesign(db, id.data));
  if (!design) return new Response(null, { status: 404 });
  const [owner] = key.data.split("/");
  const currentBrand = await getCanvasBrand(design.sourceKey);
  const historicalDevFont =
    design.sourceKey.split("/")[1] === "dev-storage" &&
    documentFontKeys(design.document).includes(key.data) &&
    z.uuid().safeParse(owner).success;
  const brand =
    currentBrand?.id === owner
      ? currentBrand
      : historicalDevFont
        ? await withCanvasDatabase((db) => getBrand(db, owner))
        : undefined;
  const font = brand?.fonts.find((item) => item.key === key.data);
  if (!font || !brand || !font.contentType.startsWith("font/"))
    return new Response(null, { status: 404 });
  const storage = createStorage(brand.id);
  try {
    const file = await storage.get(font.key);
    return new Response(Uint8Array.from(file.bytes), {
      headers: {
        "Content-Type": font.contentType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } finally {
    storage.close();
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ designId: string }> },
) {
  if (Number(request.headers.get("content-length")) > 1024 * 1024)
    return new Response(null, { status: 413 });
  const id = z.uuid().safeParse((await params).designId);
  if (!id.success) return new Response(null, { status: 400 });
  const design = await withCanvasDatabase((db) => getCanvasDesign(db, id.data));
  if (!design) return new Response(null, { status: 404 });
  const brand = await getCanvasBrand(design.sourceKey);
  if (!brand || brand.archivedAt) return new Response(null, { status: 404 });
  const form = await request.formData().catch(() => null);
  const saved = await saveCanvasFont(brand.id, form?.get("asset"));
  return new Response(null, { status: saved ? 204 : 400 });
}
