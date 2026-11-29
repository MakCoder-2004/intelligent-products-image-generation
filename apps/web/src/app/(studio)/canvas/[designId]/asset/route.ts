import { normalizeCanvasImage } from "@ipig/canvas/image";
import { imageKeys, imageKeySchema } from "@ipig/canvas/schema";
import { getCanvasDesign } from "@ipig/db/canvas-queries";
import { z } from "zod";
import { readCanvasImage, withCanvasDatabase } from "../../../../../canvas/server";

export async function GET(request: Request, { params }: { params: Promise<{ designId: string }> }) {
  const id = z.uuid().safeParse((await params).designId);
  const key = imageKeySchema.safeParse(new URL(request.url).searchParams.get("key"));
  if (!id.success || !key.success) return new Response(null, { status: 400 });

  const design = await withCanvasDatabase((db) => getCanvasDesign(db, id.data));
  if (!design || !imageKeys(design.document).includes(key.data))
    return new Response(null, { status: 404 });
  const image = await readCanvasImage(key.data);
  if (!image) return new Response(null, { status: 404 });
  const png = await normalizeCanvasImage(image.bytes).catch(() => null);
  if (!png) return new Response(null, { status: 415 });

  return new Response(Uint8Array.from(png), {
    headers: {
      "Content-Type": "image/png",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=300",
    },
  });
}
