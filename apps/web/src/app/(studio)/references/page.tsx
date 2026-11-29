import { ReferenceWorkspace, type ReferenceFilters } from "./reference-workspace";

export default function ReferencesPage({
  searchParams,
}: {
  searchParams: Promise<ReferenceFilters>;
}) {
  return <ReferenceWorkspace searchParams={searchParams} />;
}
