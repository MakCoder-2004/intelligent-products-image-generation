import { ReferenceWorkspace, type ReferenceFilters } from "../reference-workspace";

export default async function ReferenceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<ReferenceFilters>;
}) {
  return <ReferenceWorkspace id={(await params).id} searchParams={searchParams} />;
}
