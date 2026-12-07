import type { BrandKey } from "@/lib/brands/registry";

/**
 * Brandets præfiks på login-udbydernes env-navne (docs/specs/timewren-cloud.md
 * → 5, "Login-udbydere"): TimeTrack og selvhost læser GOOGLE_CLIENT_ID,
 * OIDC_CLIENT_ID osv., TimeWren Cloud TIMEWREN_GOOGLE_CLIENT_ID osv.
 */
const ENV_PREFIX: Record<BrandKey, string> = {
  timetrack: "",
  timewren: "TIMEWREN_",
};

export function brandEnvPrefix(brand: BrandKey): string {
  return ENV_PREFIX[brand];
}
