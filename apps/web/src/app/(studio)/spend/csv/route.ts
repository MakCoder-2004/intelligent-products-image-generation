import { csvRow } from "@ipig/core";
import { listRecordedSpend, spendRangeSchema } from "@ipig/db/spend-queries";
import { withDatabase } from "../../../../brand/selection";

export async function GET(request: Request) {
  const range = spendRangeSchema.safeParse(new URL(request.url).searchParams.get("range")).data ?? "14";
  const rows = await withDatabase((db) => listRecordedSpend(db, range, new Date()));
  const header = csvRow(["time_utc", "operation", "batch", "SKU", "variant", "provider", "model", "cost_usd"]);
  const csv = "\uFEFF" + header + rows.map((row) => csvRow([
    row.at.toISOString(), row.operation, row.batch ?? row.batchId, row.sku, row.position,
    row.provider === "openai" ? "Credits" : "Codex", row.model, row.cost,
  ])).join("");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="spend-${range}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
