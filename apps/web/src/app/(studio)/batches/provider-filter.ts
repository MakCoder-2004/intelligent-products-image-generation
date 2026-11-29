import { providerIdSchema, type ProviderId } from "@ipig/core";

export const providerFilters = ["all", ...providerIdSchema.options] as const;
export type ProviderFilter = (typeof providerFilters)[number];

export function parseProviderFilter(value: unknown): ProviderFilter {
  const result = providerIdSchema.safeParse(value);
  return result.success ? result.data : "all";
}

export function matchesProviderFilter(filter: ProviderFilter, provider?: ProviderId) {
  return filter === "all" || filter === provider;
}
