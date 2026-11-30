import { imageKeySchema } from "@ipig/canvas/schema";
import {
  canvasProvenanceSchema,
  findCanvasAttempt,
  openCanvasDesign,
} from "@ipig/db/canvas-queries";
import { z } from "zod";
import { readCanvasImage, withCanvasDatabase } from "../../../../canvas/server";

const entrySchema = z.object({
  key: imageKeySchema,
  from: z.enum(["gallery", "review", "batch", "dev"]).optional(),
  variantId: z.uuid().optional(),
  attemptId: z.uuid().optional(),
  provenance: z.string().max(1200).optional(),
});

export async function GET(request: Request) {
  const url = new URL(request.url);
  const entry = entrySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!entry.success) return new Response(null, { status: 400 });
  const { key, from, variantId, attemptId } = entry.data;
  let provenance: z.infer<typeof canvasProvenanceSchema> | undefined;
  if (entry.data.provenance) {
    try {
      provenance = canvasProvenanceSchema.parse(JSON.parse(entry.data.provenance));
    } catch {
      return new Response(null, { status: 400 });
    }
  }

  if (!(await readCanvasImage(key))) return new Response(null, { status: 404 });
  const designId = await withCanvasDatabase(async (db) => {
    const attempt = await findCanvasAttempt(db, { key, variantId, attemptId });
    if (!attempt && (variantId || attemptId)) return;
    return openCanvasDesign(db, { key, attempt, provenance });
  });
  if (!designId) return new Response(null, { status: 404 });

  const query = from ? `?${new URLSearchParams({ from })}` : "";
  // A relative Location keeps the browser on the host it used; Next can report a different host in request.url.
  return new Response(null, {
    status: 303,
    headers: { Location: `/canvas/${designId}${query}`, "Cache-Control": "no-store" },
  });
}
