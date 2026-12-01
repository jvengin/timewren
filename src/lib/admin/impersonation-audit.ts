import { and, eq, isNotNull, lt, type SQL, sql } from "drizzle-orm";
import type { db as DbType } from "@/lib/db";
import { adminActivityLogs, members, sessions, users } from "@/lib/db/schema";
import { logOrgAudit } from "@/lib/org-audit";
import { logAdminAction } from "@/lib/trpc/routers/admin/shared";
import { readImpersonationReason } from "./impersonation-reason";

/**
 * Server-side audit of support impersonation (#1375). Better Auth's admin
 * plugin creates and deletes the impersonation session; the auth hooks in
 * src/lib/auth.ts call these helpers, so start, stop and expiry are logged
 * whatever client started them. The admin is always the actor
 * (`session.impersonatedBy`), the user the target.
 *
 * Better Auth's adapter runs without transactions, so the hooks cannot
 * share one with its writes. Instead the end is written in the same
 * transaction as our own delete of the session, and the start right after
 * Better Auth's insert, before the token is handed out, with the session
 * removed again if the audit fails. Either way a failed audit write stops
 * the change, and the log never records a change that did not happen.
 *
 * Order: the start transaction locks the session row, so a concurrent
 * delete waits for the start to commit and logs its end after it. A
 * session deleted before its start was logged was never handed out: the
 * start then fails (no cookie), and the delete logs no end, because only
 * sessions with a logged start can end.
 */

type Db = typeof DbType;

export interface ImpersonationSession {
  id: string;
  userId: string;
  impersonatedBy?: string | null;
  expiresAt: Date | string;
}

/**
 * Why an impersonation session ended. A session deleted after its
 * expiry (Better Auth cleans it up on the next request, or the sweep does)
 * expired; otherwise the admin stopped it, signed out or it was revoked.
 */
export function impersonationEndAction(
  session: Pick<ImpersonationSession, "expiresAt">,
  now: Date = new Date(),
): "impersonation_expired" | "impersonation_stopped" {
  return new Date(session.expiresAt).getTime() <= now.getTime()
    ? "impersonation_expired"
    : "impersonation_stopped";
}

/**
 * The start of an impersonation session, with the reason, also per org
 * (#466). Throws when the admin row cannot be written. The auth hook calls
 * it through `recordImpersonationStart`.
 */
export async function auditImpersonationStart(
  db: Db,
  session: ImpersonationSession,
  headers: Headers | null,
): Promise<void> {
  const adminId = session.impersonatedBy;
  if (!adminId) return;
  const target = await db.query.users.findFirst({
    where: eq(users.id, session.userId),
    columns: { name: true, email: true },
  });
  await logAdminAction(
    db,
    adminId,
    "impersonate_user",
    session.userId,
    {
      reason: readImpersonationReason(headers),
      targetEmail: target?.email ?? null,
      targetName: target?.name ?? null,
      sessionId: session.id,
      expiresAt: new Date(session.expiresAt).toISOString(),
    },
    headers,
  );

  // Visible to the org admin: one row in each of the user's organisations.
  // Never the reason, which can hold support-internal details.
  const memberships = await db.query.members.findMany({
    where: eq(members.userId, session.userId),
    columns: { organizationId: true },
  });
  for (const m of memberships) {
    await logOrgAudit(
      db,
      m.organizationId,
      adminId,
      "admin_impersonation_started",
      {
        targetUserId: session.userId,
        targetEmail: target?.email,
        metadata: { targetName: target?.name ?? null },
      },
    );
  }
}

/** Who or what ended the session, for the audit row. */
export interface ImpersonationEndContext {
  /** Endpoint or job, e.g. `/admin/stop-impersonating`. */
  path?: string | null;
  /** The ending request's headers; null when it is not the admin's own. */
  headers?: Headers | null;
  /** The user, when they revoked the support session themselves. */
  endedBy?: string | null;
}

/**
 * The end of an impersonation session: the admin stopped it, it was
 * revoked, or it expired. Throws when the row cannot be written.
 */
export async function auditImpersonationEnd(
  db: Db,
  session: ImpersonationSession,
  context: ImpersonationEndContext | null,
  now: Date = new Date(),
): Promise<void> {
  const adminId = session.impersonatedBy;
  if (!adminId) return;
  // The `satisfies` names the actions for audit-actions.test.ts's scan.
  const action = impersonationEndAction(session, now) satisfies
    | "impersonation_expired"
    | "impersonation_stopped";
  await logAdminAction(
    db,
    adminId,
    action,
    session.userId,
    {
      sessionId: session.id,
      expiresAt: new Date(session.expiresAt).toISOString(),
      via: context?.path ?? null,
      ...(context?.endedBy ? { endedBy: context.endedBy } : {}),
    },
    // An expiry is not the admin's request; its IP would be misleading.
    action === "impersonation_expired" ? null : (context?.headers ?? null),
  );
}

const endedSessionColumns = {
  id: sessions.id,
  userId: sessions.userId,
  impersonatedBy: sessions.impersonatedBy,
  expiresAt: sessions.expiresAt,
};

/**
 * Whether the start of this impersonation session was logged. Sessions
 * without one were never handed out (the start failed, or a delete beat
 * it), so their deletion is not the end of an impersonation. Sessions
 * started before #1375 have no such row either; they lasted at most an
 * hour after the deploy.
 */
async function startWasLogged(
  db: Db,
  session: ImpersonationSession,
): Promise<boolean> {
  const [row] = await db
    .select({ id: adminActivityLogs.id })
    .from(adminActivityLogs)
    .where(
      and(
        eq(adminActivityLogs.action, "impersonate_user"),
        eq(adminActivityLogs.targetUserId, session.userId),
        sql`${adminActivityLogs.details}->>'sessionId' = ${session.id}`,
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Deletes sessions outside Better Auth (whose delete hooks then do not
 * run) and logs the end of every impersonation session among them. Delete
 * and audit share one transaction: if an audit row cannot be written, the
 * sessions stay, so nothing ends unlogged and a retry logs it. A session
 * whose start was never logged ends without a row (see the header).
 */
export async function deleteSessionsWithAudit(
  db: Db,
  where: SQL | undefined,
  context: ImpersonationEndContext,
  now: Date = new Date(),
): Promise<number> {
  return db.transaction(async (tx) => {
    const deleted = await tx
      .delete(sessions)
      .where(where)
      .returning(endedSessionColumns);
    for (const session of deleted) {
      if (!session.impersonatedBy) continue;
      if (!(await startWasLogged(tx as unknown as Db, session))) continue;
      await auditImpersonationEnd(tx as unknown as Db, session, context, now);
    }
    return deleted.length;
  });
}

/** The new session was deleted before its start could be logged. */
export class ImpersonationSessionGoneError extends Error {
  constructor(sessionId: string) {
    super(`Impersonation session ${sessionId} was deleted before its start`);
    this.name = "ImpersonationSessionGoneError";
  }
}

/**
 * Session create hook, after Better Auth inserted the row and before it
 * hands out the token: log the start (admin row and org rows in one
 * transaction), so the log never names a session that was not created.
 * The transaction locks the session row first, so a concurrent delete
 * (the user revoking it) waits and logs its end after the start, and a
 * session that is already gone throws, so Better Auth hands out no cookie
 * for it. If the audit cannot be written, the new session is deleted again
 * and the error is rethrown, so Better Auth sets no cookie. Should that
 * delete also fail, the row is left with a token nobody received; the
 * sweep removes it after its expiry and, as its start was never logged,
 * logs no end for it.
 */
export async function recordImpersonationStart(
  db: Db,
  session: ImpersonationSession,
  headers: Headers | null,
): Promise<void> {
  if (!session.impersonatedBy) return;
  try {
    await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.id, session.id))
        .for("update");
      if (!row) throw new ImpersonationSessionGoneError(session.id);
      await auditImpersonationStart(tx as unknown as Db, session, headers);
    });
  } catch (error) {
    try {
      await db.delete(sessions).where(eq(sessions.id, session.id));
    } catch (cleanupError) {
      console.error(
        "[impersonation-audit] Could not remove the unaudited session:",
        cleanupError,
      );
    }
    throw error;
  }
}

/**
 * Session delete hook (Stop, sign-out, revoke, Better Auth's expiry
 * cleanup): delete the impersonation session and log its end in one
 * transaction, before Better Auth's own delete, which then finds no row.
 * A failed audit write rolls the delete back, so the session stays and is
 * not logged as ended; `RETURNING` makes a retry or a concurrent delete
 * log it once.
 */
export async function endImpersonationSession(
  db: Db,
  session: ImpersonationSession,
  context: ImpersonationEndContext | null,
  now: Date = new Date(),
): Promise<void> {
  if (!session.impersonatedBy) return;
  await deleteSessionsWithAudit(
    db,
    eq(sessions.id, session.id),
    context ?? {},
    now,
  );
}

/**
 * Endpoints where the delete hook returns `false` after its own delete,
 * so Better Auth skips its now redundant DELETE. On Stop that DELETE runs
 * between our commit and restoring the admin's cookie: if it failed, the
 * browser would keep the dead support cookie and a second Stop could not
 * help (it needs a live support session). Only for paths that delete one
 * session through `deleteSession` (better-auth 1.7, admin plugin's
 * stopImpersonating): in a mass delete, `false` would abort the DELETE of
 * every other session in the call.
 */
const SINGLE_DELETE_PATHS = new Set(["/admin/stop-impersonating"]);

export function skipsBetterAuthDelete(path: string | null | undefined) {
  return path != null && SINGLE_DELETE_PATHS.has(path);
}

/** The part of Better Auth's endpoint context the delete hook reads. */
export interface DeleteHookContext {
  path?: string | null;
  headers?: Headers | null;
  request?: { headers?: Headers | null } | null;
}

/**
 * Better Auth's `session.delete.before` hook (src/lib/auth.ts): ends an
 * impersonation session with its audit row, and returns `false` where
 * Better Auth's own delete must be skipped. Throws when the end cannot be
 * audited; the session then stays.
 */
export async function onImpersonationSessionDelete(
  db: Db,
  session: ImpersonationSession,
  context: DeleteHookContext | null | undefined,
): Promise<false | undefined> {
  if (!session.impersonatedBy) return undefined;
  await endImpersonationSession(db, session, {
    path: context?.path,
    headers: context?.headers ?? context?.request?.headers ?? null,
  });
  return skipsBetterAuthDelete(context?.path) ? false : undefined;
}

/**
 * Expired impersonation sessions that nobody touched again stay in the
 * table, so their end is never seen by the delete hook. The daily cleanup
 * deletes them and logs the expiry in one transaction: a failed audit
 * write keeps the rows for the next run, and `RETURNING` logs each once.
 */
export async function sweepExpiredImpersonations(
  db: Db,
  now: Date = new Date(),
): Promise<number> {
  return deleteSessionsWithAudit(
    db,
    and(isNotNull(sessions.impersonatedBy), lt(sessions.expiresAt, now)),
    { path: "cron:webhook-cleanup" },
    now,
  );
}
