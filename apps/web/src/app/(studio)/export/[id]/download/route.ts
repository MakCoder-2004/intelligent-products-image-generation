import { exportApprovalsAreCurrent, getBrandExport, lockExportScope, storedExportScope } from "@ipig/db/export-queries";
import { createStorage } from "@ipig/db/storage";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../../../../../brand/selection";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const brandId = await getSelectedBrandId();
  if (!brandId || !z.uuid().safeParse(id).success) return new Response(null, { status: 404 });
  return withDatabase((db) => db.transaction(async (tx) => {
    const row = await getBrandExport(tx, brandId, id);
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (row?.status !== "ready" || !row.fileKey) return new Response(null, { status: 404, headers });
    await lockExportScope(tx, brandId, storedExportScope(row), row.options);
    if (!await exportApprovalsAreCurrent(tx, row)) {
      headers.set("Location", `/export?export=${id}`);
      return new Response(null, { status: 303, headers });
    }
    const storage = createStorage(brandId);
    try {
      headers.set("Location", await storage.signedUrl(row.fileKey, 300, `approved-images-${id}.zip`));
      return new Response(null, { status: 303, headers });
    } finally {
      storage.close();
    }
  }));
}
