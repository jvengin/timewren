import { AsyncLocalStorage } from "node:async_hooks";
import { tryGetCurrentAuthEndpointContext } from "@better-auth/core/context";

/**
 * The admin behind the current request when it runs in an impersonation
 * session (#1375). The tRPC auth middleware sets it from
 * `session.impersonatedBy`; the audit helpers (logAdminAction, logOrgAudit)
 * read it, so a row written while an admin acts as a user names the admin,
 * not only the user. Outside a request (cron, scripts) it is null.
 *
 * Better Auth endpoints (accepting an invitation and the other org plugin
 * hooks) do not pass through tRPC. There the session comes from Better
 * Auth's own request context, which its session middleware fills in.
 */
const storage = new AsyncLocalStorage<string>();

export function runAsImpersonator<T>(
  impersonatedBy: string | null | undefined,
  fn: () => T,
): T {
  return impersonatedBy ? storage.run(impersonatedBy, fn) : fn();
}

function betterAuthImpersonator(): string | null {
  try {
    const session = tryGetCurrentAuthEndpointContext()?.context?.session as
      | { session?: { impersonatedBy?: string | null } | null }
      | null
      | undefined;
    return session?.session?.impersonatedBy || null;
  } catch {
    return null;
  }
}

export function currentImpersonator(): string | null {
  return storage.getStore() ?? betterAuthImpersonator();
}

/** Adds `impersonatedBy` to audit details when an admin is impersonating. */
export function withImpersonator<T extends Record<string, unknown>>(
  details: T | null | undefined,
): T | (T & { impersonatedBy: string }) | null | undefined {
  const impersonatedBy = currentImpersonator();
  if (!impersonatedBy) return details;
  return { ...(details ?? ({} as T)), impersonatedBy };
}
