import { getCanvasDesign, getCanvasEditImages, getCanvasEditStatus, getCanvasProvenance, listCanvasVersions } from "@ipig/db/canvas-queries";
import { listTemplates } from "@ipig/db/template-queries";
import { notFound } from "next/navigation";
import { z } from "zod";
import { CanvasEditor } from "../../../../canvas/editor";
import { getCanvasKit } from "../../../../canvas/asset-server";
import { getCanvasEditEstimates } from "../../../../canvas/ai-server";
import { withCanvasDatabase } from "../../../../canvas/server";
import { getSelectedBrandId } from "../../../../brand/selection";
import { templateCards } from "../../../../canvas/template-data";

const returnRoutes = {
  gallery: "/products",
  review: "/review",
  batch: "/batches",
};
const entry = z.enum(["gallery", "review", "batch", "dev", "template"]);

export default async function CanvasPage({
  params,
  searchParams,
}: {
  params: Promise<{ designId: string }>;
  searchParams: Promise<{ from?: string | string[]; application?: string | string[] }>;
}) {
  const [{ designId }, { from, application }, brandId] = await Promise.all([params, searchParams, getSelectedBrandId()]);
  const id = z.uuid().safeParse(designId);
  if (!id.success) notFound();
  const data = await withCanvasDatabase(async (db) => {
    const design = await getCanvasDesign(db, id.data);
    if (!design) return;
    const versions = await listCanvasVersions(db, design.id, design.currentVersion);
    const generation = design.attemptId
      ? await getCanvasProvenance(db, design.attemptId)
      : undefined;
    const editImages = await getCanvasEditImages(db, design.id);
    const editStatus = await getCanvasEditStatus(db, design.id);
    const estimates = await getCanvasEditEstimates(db);
    const templates = brandId && design.sourceKey.startsWith(`${brandId}/`) ? await listTemplates(db, brandId) : undefined;
    return { design, versions, generation, editImages, editStatus, estimates, templates };
  });
  if (!data) notFound();

  const { design, versions, generation } = data;
  const origin = entry.safeParse(from);
  const back = origin.success ? origin.data : design.variantId ? "review" : "gallery";
  const applicationId = z.uuid().safeParse(application).data;
  const backHref =
    back === "dev"
      ? `/dev/canvas?${new URLSearchParams({ key: design.sourceKey })}`
      : back === "template"
        ? applicationId ? `/batches/templates/${applicationId}` : "/batches"
        : returnRoutes[back];
  const fileName = design.sourceKey.split("/").at(-1);
  return (
    <CanvasEditor
      key={`${design.id}:${design.revision}`}
      id={design.id}
      document={design.document}
      revision={design.revision}
      version={design.currentVersion}
      versions={versions.map(({ updatedAt, ...version }) => ({
        ...version,
        updatedAt: updatedAt.toISOString(),
      }))}
      sourceName={fileName === "original" ? undefined : fileName}
      productTitle={generation?.productTitle}
      backHref={backHref}
      initialKit={await getCanvasKit(design.sourceKey)}
      provenance={generation?.provenance ?? design.provenance ?? undefined}
      editImages={data.editImages}
      initialEditStatus={data.editStatus}
      estimates={data.estimates}
      initialTemplates={brandId && data.templates ? await templateCards(brandId, data.templates) : undefined}
      approval={design.variantId ? generation?.approval ?? "pending" : undefined}
    />
  );
}
