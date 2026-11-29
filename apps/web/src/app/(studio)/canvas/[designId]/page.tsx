import { getCanvasDesign, getCanvasEditImages, getCanvasEditStatus, getCanvasProvenance, listCanvasVersions } from "@ipig/db/canvas-queries";
import { notFound } from "next/navigation";
import { z } from "zod";
import { CanvasEditor } from "../../../../canvas/editor";
import { getCanvasKit } from "../../../../canvas/asset-server";
import { getCanvasEditEstimates } from "../../../../canvas/ai-server";
import { withCanvasDatabase } from "../../../../canvas/server";

const returnRoutes = {
  gallery: "/products",
  review: "/review",
  batch: "/batches",
};
const entry = z.enum(["gallery", "review", "batch", "dev"]);

export default async function CanvasPage({
  params,
  searchParams,
}: {
  params: Promise<{ designId: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const [{ designId }, { from }] = await Promise.all([params, searchParams]);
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
    return { design, versions, generation, editImages, editStatus, estimates };
  });
  if (!data) notFound();

  const { design, versions, generation } = data;
  const origin = entry.safeParse(from);
  const back = origin.success ? origin.data : design.variantId ? "review" : "gallery";
  const backHref =
    back === "dev"
      ? `/dev/canvas?${new URLSearchParams({ key: design.sourceKey })}`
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
      backHref={backHref}
      initialKit={await getCanvasKit(design.sourceKey)}
      provenance={generation?.provenance ?? design.provenance ?? undefined}
      editImages={data.editImages}
      initialEditStatus={data.editStatus}
      estimates={data.estimates}
      approval={design.variantId ? generation?.approval ?? "pending" : undefined}
    />
  );
}
