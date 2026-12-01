import { type SQL, type SQLWrapper, sql } from "drizzle-orm";
import { organizations, users } from "@/lib/db/schema";
import { type BrandFilter, selectedBrand } from "./brand-filter";

/**
 * Condition for the admin brand filter (#1380), or undefined for both
 * brands. `brand` is the brand column to match, by default the user's
 * (`users.brand`); for raw SQL with an alias pass e.g. sql`u.brand`.
 */
export function brandCondition(
  filter: BrandFilter | null | undefined,
  brand: SQLWrapper = users.brand,
): SQL | undefined {
  const key = selectedBrand(filter);
  return key ? sql`${brand} = ${key}` : undefined;
}

/**
 * The brand a subscription bills under: its workspace's brand, else the
 * owner's. Needs `organizations` left-joined on the subscription's workspace.
 */
export const subscriptionBrandSql = sql<string>`coalesce(${organizations.brand}, ${users.brand})`;
