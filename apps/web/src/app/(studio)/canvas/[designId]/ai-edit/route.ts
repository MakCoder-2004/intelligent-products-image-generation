import { canvasEditRequestSchema } from "@ipig/canvas/ai-edit";
import { getCanvasDesign, getCanvasEditStatus, queueCanvasEdit } from "@ipig/db/canvas-queries";
import { createStorage } from "@ipig/db/storage";
import { z } from "zod";
import { getSelectedBrandId } from "../../../../../brand/selection";
import { canvasEditsEnabled, readMask } from "../../../../../canvas/ai-server";
import { withCanvasDatabase } from "../../../../../canvas/server";
import { getAnalysisProducer } from "../../../products/analysis-queue";

type RouteContext = { params: Promise<{ designId: string }> };

function canEdit(sourceKey: string, selected: string | undefined | null) {
  const [brand, collection] = sourceKey.split("/");
  return collection === "dev-storage" || brand === selected;
}

export async function GET(request: Request, { params }: RouteContext) {
  const designId = z.uuid().safeParse((await params).designId);
  const id = z.uuid().safeParse(new URL(request.url).searchParams.get("id"));
  if (!designId.success || !id.success) return new Response(null, { status: 400 });
  const selected = await getSelectedBrandId();
  return withCanvasDatabase(async (db) => {
    const design = await getCanvasDesign(db, designId.data);
    if (!design || !canEdit(design.sourceKey, selected)) return new Response(null, { status: 404 });
    const status = await getCanvasEditStatus(db, designId.data, id.data);
    return status ? Response.json(status) : new Response(null, { status: 404 });
  });
}

export async function POST(request: Request, { params }: RouteContext) {
  if (!canvasEditsEnabled()) return new Response(null, { status: 403 });
  if (Number(request.headers.get("content-length")) > 410_000)
    return new Response(null, { status: 413 });
  const designId = z.uuid().safeParse((await params).designId);
  const input = canvasEditRequestSchema.safeParse(await request.json().catch(() => null));
  if (!designId.success || !input.success) return new Response(null, { status: 400 });
  const selected = await getSelectedBrandId();
  return withCanvasDatabase(async (db) => {
    const design = await getCanvasDesign(db, designId.data);
    if (!design || !canEdit(design.sourceKey, selected)) return new Response(null, { status: 404 });
    const brand = design.sourceKey.split("/")[0];
    const { id, revision, provider, operation } = input.data;
    const brush = input.data.operation === "extend" ? undefined : input.data.mask;
    const savedMask = brush ? await readMask(brush, brand, design.id, id) : undefined;
    if (brush && !savedMask) return new Response(null, { status: 400 });
    const result = await queueCanvasEdit(
      db,
      await getAnalysisProducer(),
      {
        designId: design.id,
        id,
        revision,
        scope: brand,
        request:
          input.data.operation === "extend"
            ? { provider, operation, size: input.data.size }
            : { provider, operation, instruction: input.data.instruction, mask: savedMask?.mask },
      },
      savedMask &&
        (async () => {
          const storage = createStorage(brand);
          try {
            await storage.put(savedMask.mask.key, savedMask.bytes, "image/png");
          } finally {
            storage.close();
          }
        }),
    );
    if (result === "missing") return new Response(null, { status: 404 });
    if (result === "conflict") return new Response(null, { status: 409 });
    return Response.json(result, { status: 202 });
  });
}
