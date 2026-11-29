import { getCanvasDesign } from "@ipig/db/canvas-queries";
import { z } from "zod";
import {
  getCanvasBrand,
  getCanvasKit,
  saveCanvasSticker,
  snapshotCanvasLogo,
} from "../../../../../canvas/asset-server";
import { withCanvasDatabase } from "../../../../../canvas/server";
import { imageAssetSize, stickerFile } from "../../../../../canvas/sticker-files";
import { readCanvasImage } from "../../../../../canvas/server";

type Context = { params: Promise<{ designId: string }> };
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("logo") }),
  z.object({ action: z.literal("upload"), file: stickerFile }),
  z.object({ action: z.literal("sticker"), key: z.string().max(1024) }),
]);

async function findDesign({ params }: Context) {
  const id = z.uuid().safeParse((await params).designId);
  return id.success ? withCanvasDatabase((db) => getCanvasDesign(db, id.data)) : undefined;
}

export async function GET(_request: Request, context: Context) {
  const design = await findDesign(context);
  return design
    ? Response.json(await getCanvasKit(design.sourceKey), {
        headers: { "Cache-Control": "no-store" },
      })
    : new Response(null, { status: 404 });
}

export async function POST(request: Request, context: Context) {
  if (Number(request.headers.get("content-length")) > 1024 * 1024)
    return new Response(null, { status: 413 });
  const design = await findDesign(context);
  if (!design) return new Response(null, { status: 404 });
  const brand = await getCanvasBrand(design.sourceKey);
  if (!brand || brand.archivedAt || !design.sourceKey.startsWith(`${brand.id}/`))
    return new Response(null, { status: 404 });
  const form = await request.formData().catch(() => null);
  const result = actionSchema.safeParse(form && Object.fromEntries(form));
  if (!result.success) return new Response(null, { status: 400 });

  const action = result.data;
  if (action.action === "sticker") {
    const kit = await getCanvasKit(design.sourceKey);
    const sticker = kit.stickers.find(({ key }) => key === action.key);
    if (!sticker) return new Response(null, { status: 404 });
    const image = await readCanvasImage(sticker.key);
    const size = image?.contentType && (await imageAssetSize(image.bytes, image.contentType));
    return size ? Response.json({ ...sticker, ...size }) : new Response(null, { status: 415 });
  }
  const image =
    action.action === "logo"
      ? await snapshotCanvasLogo(brand)
      : await saveCanvasSticker(brand.id, action.file);
  return image ? Response.json(image) : new Response(null, { status: 400 });
}
