import { rasterizeSceneImage } from "@ipig/canvas/image";
import { formatImageKeys, imageKeySchema, maxCanvasDimension } from "@ipig/canvas/schema";
import { hasCanvasSticker } from "@ipig/db/canvas-asset-queries";
import { getCanvasDesign, hasCanvasEditImage } from "@ipig/db/canvas-queries";
import { z } from "zod";
import { readCanvasImage, withCanvasDatabase } from "../../../../../canvas/server";
import { isSafeStickerSvg } from "../../../../../canvas/sticker-files";

export async function GET(request: Request, { params }: { params: Promise<{ designId: string }> }) {
  const id = z.uuid().safeParse((await params).designId);
  const query = new URL(request.url).searchParams;
  const key = imageKeySchema.safeParse(query.get("key"));
  const dimension = z.coerce.number().int().min(1).max(maxCanvasDimension);
  const size = z.object({ width: dimension, height: dimension }).safeParse({
    width: query.get("width") ?? maxCanvasDimension,
    height: query.get("height") ?? maxCanvasDimension,
  });
  if (!id.success || !key.success || !size.success) return new Response(null, { status: 400 });

  const design = await withCanvasDatabase((db) => getCanvasDesign(db, id.data));
  if (!design) return new Response(null, { status: 404 });
  const brand = design.sourceKey.split("/")[0];
  const [owner, collection] = key.data.split("/");
  if (owner !== brand) return new Response(null, { status: 404 });
  if (key.data !== design.sourceKey && !formatImageKeys(design.document).includes(key.data) && collection !== "canvas-logos") {
    const edited = collection === "canvas-edits" &&
      (await withCanvasDatabase((db) => hasCanvasEditImage(db, design.id, key.data)));
    const sticker =
      collection === "canvas-stickers" &&
      z.uuid().safeParse(brand).success &&
      (await withCanvasDatabase((db) => hasCanvasSticker(db, brand, key.data)));
    if (!edited && !sticker) return new Response(null, { status: 404 });
  }
  const image = await readCanvasImage(key.data);
  if (!image) return new Response(null, { status: 404 });
  if (image.contentType === "image/svg+xml" && !isSafeStickerSvg(image.bytes))
    return new Response(null, { status: 415 });
  const png = await rasterizeSceneImage(image.bytes, size.data).catch(() => null);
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
