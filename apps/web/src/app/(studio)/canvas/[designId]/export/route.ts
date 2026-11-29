import { availableFormats } from "@ipig/canvas/formats";
import { renderPng } from "@ipig/canvas/node";
import { canvasFormatId } from "@ipig/canvas/schema";
import { getCanvasDesign, getCanvasProvenance } from "@ipig/db/canvas-queries";
import { z } from "zod";
import { readCanvasFont } from "../../../../../canvas/font-server";
import { readCanvasImage, withCanvasDatabase } from "../../../../../canvas/server";
import { isSafeStickerSvg } from "../../../../../canvas/sticker-files";

const exportRequest = z.object({
  designId: z.uuid(),
  revision: z.uuid(),
  format: z.string().regex(/^\d{1,4}x\d{1,4}$/),
});

export async function GET(request: Request, { params }: { params: Promise<{ designId: string }> }) {
  const query = new URL(request.url).searchParams;
  const input = exportRequest.safeParse({
    ...(await params),
    revision: query.get("revision"),
    format: query.get("format"),
  });
  if (!input.success) return new Response(null, { status: 400 });

  const { designId, revision, format } = input.data;
  const data = await withCanvasDatabase(async (db) => {
    const design = await getCanvasDesign(db, designId);
    if (!design) return;
    const generation = design.attemptId ? await getCanvasProvenance(db, design.attemptId) : undefined;
    const blocked = Boolean(design.variantId && generation?.approval !== "approved");
    return { design, blocked };
  });
  if (!data) return new Response(null, { status: 404 });
  if (data.blocked) return new Response(null, { status: 403 });
  const { design } = data;
  if (design.revision !== revision) return new Response(null, { status: 409 });
  const snapshot = availableFormats(design.document).find(({ size }) => canvasFormatId(size) === format);
  if (!snapshot) return new Response(null, { status: 404 });

  const brandPrefix = design.sourceKey.split("/")[0] + "/";
  const png = await renderPng(
    { ...snapshot, version: design.document.version },
    async (key) => {
      const image = key.startsWith(brandPrefix) && await readCanvasImage(key);
      if (!image || (image.contentType === "image/svg+xml" && !isSafeStickerSvg(image.bytes))) {
        throw new Error("Missing or invalid canvas image");
      }
      return Buffer.from(image.bytes);
    },
    async (key) => {
      const font = await readCanvasFont(design.sourceKey, design.document, key);
      if (!font) throw new Error("Missing canvas font");
      return Buffer.from(font.bytes);
    },
  );
  return new Response(Uint8Array.from(png), {
    headers: {
      "Content-Type": "image/png",
      "Content-Disposition": `attachment; filename="canvas-${format}.png"`,
      "Cache-Control": "no-store",
    },
  });
}
