import { imageKeySchema } from "@ipig/canvas/schema";
import { getCanvasDesign } from "@ipig/db/canvas-queries";
import { z } from "zod";
import { getCanvasBrand, saveCanvasFont } from "../../../../../canvas/asset-server";
import { readCanvasFont } from "../../../../../canvas/font-server";
import { withCanvasDatabase } from "../../../../../canvas/server";

export async function GET(request: Request, { params }: { params: Promise<{ designId: string }> }) {
  const id = z.uuid().safeParse((await params).designId);
  const key = imageKeySchema.safeParse(new URL(request.url).searchParams.get("key"));
  if (!id.success || !key.success) return new Response(null, { status: 400 });
  const design = await withCanvasDatabase((db) => getCanvasDesign(db, id.data));
  if (!design) return new Response(null, { status: 404 });
  const font = await readCanvasFont(design.sourceKey, design.document, key.data);
  if (!font) return new Response(null, { status: 404 });
  return new Response(Uint8Array.from(font.bytes), {
    headers: {
      "Content-Type": font.contentType,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
    },
  });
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
