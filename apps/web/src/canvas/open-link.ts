import type { CanvasProvenance } from "@ipig/db/canvas-queries";

export type CanvasEntry = "gallery" | "review" | "batch" | "dev";

export function canvasOpenHref(
  key: string,
  options: {
    from?: CanvasEntry;
    variantId?: string;
    attemptId?: string;
    provenance?: CanvasProvenance;
  } = {},
) {
  const query = new URLSearchParams({ key });
  const { from, variantId, attemptId, provenance } = options;
  if (from) query.set("from", from);
  if (variantId) query.set("variantId", variantId);
  if (attemptId) query.set("attemptId", attemptId);
  if (provenance) query.set("provenance", JSON.stringify(provenance));
  return `/canvas/open?${query}`;
}
