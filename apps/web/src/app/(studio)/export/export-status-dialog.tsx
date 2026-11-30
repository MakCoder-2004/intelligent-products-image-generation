"use client";

import { useRouter } from "next/navigation";
import { ExportDialog } from "./export-dialog";

export function ExportStatusDialog({ id, brandId, brandName }: {
  id: string;
  brandId: string;
  brandName?: string;
}) {
  const router = useRouter();
  return <ExportDialog brandId={brandId} brandName={brandName} target={{ id }}
    onQueued={(nextId) => router.replace(`/export?export=${nextId}`)}
    onClose={() => router.replace("/export")} />;
}
