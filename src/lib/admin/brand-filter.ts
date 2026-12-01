import { z } from "zod";
import { BRAND_KEYS, type BrandKey } from "@/lib/brands/registry";

/**
 * Brand filter on the admin metric pages (#1380): TimeTrack, TimeWren or both.
 * Pure (no database imports) so the client can parse the `?brand=` URL
 * parameter with the same rules as the server. The SQL condition lives in
 * brand-filter-sql.ts.
 */
export type BrandFilter = BrandKey | "all";

export const BRAND_FILTER_PARAM = "brand";

export const BRAND_FILTER_VALUES: readonly BrandFilter[] = [
  "all",
  ...BRAND_KEYS,
];

/** Metric procedures accept `brand`; missing means both brands. */
export const brandFilterSchema = z
  .enum(["all", ...BRAND_KEYS] as [BrandFilter, ...BrandFilter[]])
  .optional();

/** URL value → filter. Anything unknown or missing is "all". */
export function parseBrandFilter(
  value: string | null | undefined,
): BrandFilter {
  return BRAND_FILTER_VALUES.includes(value as BrandFilter)
    ? (value as BrandFilter)
    : "all";
}

/** The brand to filter on, or null for both brands. */
export function selectedBrand(
  filter: BrandFilter | null | undefined,
): BrandKey | null {
  return filter && filter !== "all" ? filter : null;
}

/**
 * Query string with the filter set (or removed for "all"), keeping the other
 * parameters, e.g. `?tab=`. Returns "" or "?…".
 */
export function withBrandFilter(search: string, filter: BrandFilter): string {
  const params = new URLSearchParams(search);
  if (filter === "all") params.delete(BRAND_FILTER_PARAM);
  else params.set(BRAND_FILTER_PARAM, filter);
  const query = params.toString();
  return query ? `?${query}` : "";
}
