import {
  canvasMutationSchema,
  listCanvasVersions,
  updateCanvasDesign,
} from "@ipig/db/canvas-queries";
import { z } from "zod";
import { withCanvasDatabase } from "../../../../../canvas/server";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ designId: string }> },
) {
  const id = z.uuid().safeParse((await params).designId);
  const mutation = canvasMutationSchema.safeParse(await request.json().catch(() => null));
  if (!id.success || !mutation.success) return new Response(null, { status: 400 });

  return withCanvasDatabase(async (db) => {
    const result = await updateCanvasDesign(db, id.data, mutation.data);
    switch (result.status) {
      case "missing":
        return new Response(null, { status: 404 });
      case "invalid":
        return new Response(null, { status: 400 });
      case "conflict":
        return new Response(null, { status: 409 });
      case "ok": {
        const { revision, version, document } = result;
        if (mutation.data.action === "save") return Response.json({ revision, version });
        const versions = await listCanvasVersions(db, id.data, version);
        return Response.json({ revision, version, document, versions });
      }
    }
  });
}
