import { TRPCError } from "@trpc/server";
import {
  deleteUserAccountCompletely,
  planAccountDeletion,
} from "@/lib/account-deletion";
import { withImpersonator } from "@/lib/admin/impersonation-context";
import type { db as DbType } from "@/lib/db";
import { adminActivityLogs } from "@/lib/db/schema";

/**
 * Platform-admins sletning af en bruger følger samme regel som
 * selvbetjeningen (#918) — én fælles implementering: brugerens solo-orgs
 * slettes helt, i teams bevares organisationens data (tidsposter, fakturaer,
 * klippekort …) og peger på en anonymiseret bruger. Er brugeren eneste ejer
 * af et team, afvises sletningen, til ejerskabet er overdraget.
 *
 * Et butiksabonnement (App Store/Google Play) kan kun brugeren selv opsige;
 * admin-sletningen blokeres ikke af det.
 */
export async function deleteAllUserData(db: typeof DbType, userId: string) {
  const plan = await planAccountDeletion(db, userId);
  if (plan.blocked) {
    const names = plan.blocked.orgs.map((o) => o.name).join(", ");
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `Brugeren er eneste ejer af et team med andre medlemmer (${names}). Ejerskabet skal overdrages til et andet medlem, før brugeren kan slettes.`,
    });
  }
  return deleteUserAccountCompletely(db, userId, {
    storeSubscriptionAcknowledged: true,
  });
}

/**
 * Read-only views ("view_*", "list_*") are logged once per admin, action and
 * target per window. Admin pages poll (monitoring every 30-60 s, the audit
 * log itself every minute), and without this one open tab wrote hundreds of
 * identical rows an hour, burying the actions that matter. Changes (flag,
 * delete, role, reply, ...) are always logged. The memory is per process, so
 * several app instances may each log a view once per window; that is fine.
 */
export const VIEW_LOG_WINDOW_MS = 10 * 60_000;
const recentViews = new Map<string, number>();

export function isThrottledView(
  adminUserId: string,
  action: string,
  targetUserId: string | null,
  now: number = Date.now(),
): boolean {
  if (!action.startsWith("view_") && !action.startsWith("list_")) return false;
  const key = `${adminUserId}|${action}|${targetUserId ?? ""}`;
  const last = recentViews.get(key);
  if (last !== undefined && now - last < VIEW_LOG_WINDOW_MS) return true;
  recentViews.set(key, now);
  if (recentViews.size > 5_000) {
    for (const [k, at] of recentViews) {
      if (now - at >= VIEW_LOG_WINDOW_MS) recentViews.delete(k);
    }
  }
  return false;
}

/** Test helper: forget throttled views. */
export function resetViewThrottle() {
  recentViews.clear();
}

// Helper to log admin actions
export async function logAdminAction(
  db: Pick<typeof DbType, "insert">,
  adminUserId: string,
  action: string,
  targetUserId: string | null,
  details: Record<string, unknown> | null,
  headers: Headers | null,
) {
  if (isThrottledView(adminUserId, action, targetUserId)) return;
  const ipAddress =
    headers?.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    headers?.get("x-real-ip") ||
    null;
  const userAgent = headers?.get("user-agent") || null;

  await db.insert(adminActivityLogs).values({
    adminUserId,
    action,
    targetUserId,
    // During impersonation the session user is not the person acting (#1375).
    details: withImpersonator(details) ?? null,
    ipAddress,
    userAgent,
  });
}
