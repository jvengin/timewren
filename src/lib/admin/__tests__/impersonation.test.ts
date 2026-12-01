import { runWithEndpointContext } from "@better-auth/core/context";
import { getWithHooks } from "better-auth/db";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it } from "vitest";
import {
  auditImpersonationEnd,
  auditImpersonationStart,
  deleteSessionsWithAudit,
  endImpersonationSession,
  ImpersonationSessionGoneError,
  impersonationEndAction,
  onImpersonationSessionDelete,
  recordImpersonationStart,
  skipsBetterAuthDelete,
  sweepExpiredImpersonations,
} from "@/lib/admin/impersonation-audit";
import {
  currentImpersonator,
  runAsImpersonator,
  withImpersonator,
} from "@/lib/admin/impersonation-context";
import {
  encodeImpersonationReason,
  IMPERSONATION_REASON_HEADER,
  readImpersonationReason,
} from "@/lib/admin/impersonation-reason";
import type { db as DbType } from "@/lib/db";
import { adminActivityLogs, orgAuditLogs, sessions } from "@/lib/db/schema";
import { type AuditDb, logOrgAudit } from "@/lib/org-audit";
import {
  logAdminAction,
  resetViewThrottle,
} from "@/lib/trpc/routers/admin/shared";

type Row = Record<string, unknown>;

const dialect = new PgDialect();
/** The bound parameters of a drizzle condition, e.g. the session id. */
const paramsOf = (where: SQL | undefined) =>
  where ? (dialect.sqlToQuery(where).params as unknown[]) : [];

function fakeDb(options: {
  memberships?: string[];
  expiredSessions?: Row[];
  /** The admin audit insert fails this many times. */
  failAdminInserts?: number;
  /** Sessions whose start was logged before the test (by id). */
  startedSessions?: string[];
}) {
  const adminRows: Row[] = [];
  const orgRows: Row[] = [];
  const startLogged = (sessionId: unknown) =>
    (options.startedSessions ?? []).includes(sessionId as string) ||
    adminRows.some(
      (r) =>
        r.action === "impersonate_user" &&
        (r.details as Row | null)?.sessionId === sessionId,
    );
  const select = () => {
    let table: unknown;
    let where: SQL | undefined;
    const chain = {
      from: (t: unknown) => {
        table = t;
        return chain;
      },
      where: (w: SQL | undefined) => {
        where = w;
        return chain;
      },
      limit: async () => {
        if (table === adminActivityLogs) {
          // startWasLogged: the session id is the last parameter.
          return startLogged(paramsOf(where).at(-1)) ? [{ id: "log-1" }] : [];
        }
        return [{ name: "Ada Admin", email: "ada@example.com" }];
      },
      // SELECT … FOR UPDATE on the session row (the start's lock).
      for: async () => {
        if (table !== sessions) throw new Error("unexpected lock");
        const id = paramsOf(where).at(-1);
        return expired.filter((s) => s.id === id).map((s) => ({ id: s.id }));
      },
    };
    return chain;
  };
  let expired = options.expiredSessions ?? [];
  let failures = options.failAdminInserts ?? 0;
  const db = {
    // Rolls back like Postgres: a throw restores sessions and audit rows.
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const sessionsBefore = expired;
      const adminBefore = adminRows.length;
      try {
        return await fn(db);
      } catch (error) {
        expired = sessionsBefore;
        adminRows.length = adminBefore;
        throw error;
      }
    },
    query: {
      users: {
        findFirst: async () => ({
          name: "Ulla User",
          email: "ulla@example.com",
        }),
      },
      members: {
        findMany: async () =>
          (options.memberships ?? []).map((organizationId) => ({
            organizationId,
          })),
      },
    },
    select,
    insert: (table: unknown) => ({
      values: async (v: Row) => {
        if (table === adminActivityLogs && failures > 0) {
          failures--;
          throw new Error("audit insert failed");
        }
        if (table === adminActivityLogs) adminRows.push(v);
        else if (table === orgAuditLogs) orgRows.push(v);
        else throw new Error("unexpected table");
      },
    }),
    delete: () => ({
      where: () => ({
        returning: async () => {
          // A second sweep finds nothing: the rows are gone.
          const out = expired;
          expired = [];
          return out;
        },
        // A delete without RETURNING (removing an unaudited new session).
        // biome-ignore lint/suspicious/noThenProperty: awaitable like drizzle
        then: (ok: (v: unknown) => unknown) => {
          expired = [];
          return Promise.resolve(undefined).then(ok);
        },
      }),
    }),
  };
  return {
    db: db as unknown as typeof DbType,
    adminRows,
    orgRows,
    /** Session rows still in the fake table. */
    sessionRows: () => expired,
  };
}

const headers = (reason?: string) =>
  new Headers(
    reason === undefined
      ? { "x-forwarded-for": "192.0.2.1" }
      : {
          "x-forwarded-for": "192.0.2.1",
          [IMPERSONATION_REASON_HEADER]: encodeImpersonationReason(reason),
        },
  );

beforeEach(() => resetViewThrottle());

describe("impersonation reason header", () => {
  it("round-trips a Danish reason", () => {
    expect(
      readImpersonationReason(headers("  Kunden bad om hjælp, æøå ")),
    ).toBe("Kunden bad om hjælp, æøå");
  });

  it("rejects a missing, short, long or malformed reason", () => {
    expect(readImpersonationReason(headers())).toBeNull();
    expect(readImpersonationReason(null)).toBeNull();
    expect(readImpersonationReason(headers("ab"))).toBeNull();
    expect(readImpersonationReason(headers("x".repeat(501)))).toBeNull();
    expect(
      readImpersonationReason(
        new Headers({ [IMPERSONATION_REASON_HEADER]: "%E0%A4%A" }),
      ),
    ).toBeNull();
  });
});

describe("impersonation context", () => {
  it("is null outside an impersonated request", () => {
    expect(currentImpersonator()).toBeNull();
    expect(withImpersonator({ a: 1 })).toEqual({ a: 1 });
    expect(withImpersonator(null)).toBeNull();
  });

  it("carries the admin id across awaits", async () => {
    const seen = await runAsImpersonator("admin-1", async () => {
      await new Promise((r) => setTimeout(r, 1));
      return currentImpersonator();
    });
    expect(seen).toBe("admin-1");
    expect(currentImpersonator()).toBeNull();
  });

  it("reads the admin from Better Auth's request context outside tRPC", async () => {
    // E.g. afterAcceptInvitation while the admin acts as the user: the org
    // plugin's session middleware puts the session on the endpoint context.
    const context = {
      context: { session: { session: { impersonatedBy: "admin-1" } } },
    } as unknown as Parameters<typeof runWithEndpointContext>[0];
    const seen = await runWithEndpointContext(context, async () => {
      await new Promise((r) => setTimeout(r, 1));
      return withImpersonator({ a: 1 });
    });
    expect(seen).toEqual({ a: 1, impersonatedBy: "admin-1" });
  });

  it("a Better Auth request without impersonation adds nothing", async () => {
    const context = {
      context: { session: { session: { impersonatedBy: null } } },
    } as unknown as Parameters<typeof runWithEndpointContext>[0];
    expect(
      await runWithEndpointContext(context, () => currentImpersonator()),
    ).toBeNull();
  });

  it("does nothing without an impersonator", () => {
    expect(runAsImpersonator(null, () => currentImpersonator())).toBeNull();
    expect(
      runAsImpersonator(undefined, () => currentImpersonator()),
    ).toBeNull();
  });
});

describe("audit rows written during impersonation", () => {
  it("logAdminAction adds the impersonating admin to the details", async () => {
    const { db, adminRows } = fakeDb({});
    await runAsImpersonator("admin-1", () =>
      logAdminAction(db, "supporter-2", "support_reply", null, { x: 1 }, null),
    );
    expect(adminRows[0]).toMatchObject({
      adminUserId: "supporter-2",
      details: { x: 1, impersonatedBy: "admin-1" },
    });
  });

  it("logAdminAction leaves rows outside impersonation unchanged", async () => {
    const { db, adminRows } = fakeDb({});
    await logAdminAction(db, "admin-1", "support_reply", null, null, null);
    expect(adminRows[0]?.details).toBeNull();
  });

  it("logOrgAudit adds the impersonating admin to the metadata", async () => {
    const { db, orgRows } = fakeDb({});
    await runAsImpersonator("admin-1", () =>
      logOrgAudit(db as unknown as AuditDb, "org-1", "user-9", "org_updated", {
        metadata: { field: "name" },
      }),
    );
    expect(orgRows[0]).toMatchObject({
      actorId: "user-9",
      metadata: { field: "name", impersonatedBy: "admin-1" },
    });
  });
});

describe("impersonation start, stop and expiry", () => {
  const now = new Date("2026-11-28T12:00:00Z");
  const session = {
    id: "sess-1",
    userId: "user-9",
    impersonatedBy: "admin-1",
    expiresAt: new Date("2026-11-28T13:00:00Z"),
  };

  it("start: admin is the actor, the reason is stored, each org is told", async () => {
    const { db, adminRows, orgRows } = fakeDb({ memberships: ["o1", "o2"] });
    await auditImpersonationStart(db, session, headers("Ticket 42"));
    expect(adminRows).toEqual([
      expect.objectContaining({
        adminUserId: "admin-1",
        action: "impersonate_user",
        targetUserId: "user-9",
        ipAddress: "192.0.2.1",
        details: expect.objectContaining({
          reason: "Ticket 42",
          sessionId: "sess-1",
          targetName: "Ulla User",
        }),
      }),
    ]);
    expect(orgRows.map((r) => r.organizationId)).toEqual(["o1", "o2"]);
    expect(orgRows[0]).toMatchObject({
      actorId: "admin-1",
      action: "admin_impersonation_started",
      targetUserId: "user-9",
    });
    // The reason stays out of the org-visible log.
    expect(JSON.stringify(orgRows)).not.toContain("Ticket 42");
  });

  it("start: ignores sessions that are not impersonation", async () => {
    const { db, adminRows } = fakeDb({});
    await auditImpersonationStart(
      db,
      { ...session, impersonatedBy: null },
      headers("x y z"),
    );
    expect(adminRows).toEqual([]);
  });

  it("stop before expiry is logged as stopped with the admin's request", async () => {
    const { db, adminRows } = fakeDb({});
    await auditImpersonationEnd(
      db,
      session,
      { path: "/admin/stop-impersonating", headers: headers() },
      now,
    );
    expect(adminRows[0]).toMatchObject({
      adminUserId: "admin-1",
      action: "impersonation_stopped",
      targetUserId: "user-9",
      ipAddress: "192.0.2.1",
      details: { sessionId: "sess-1", via: "/admin/stop-impersonating" },
    });
  });

  it("a session deleted after its expiry is logged as expired, without IP", async () => {
    const { db, adminRows } = fakeDb({});
    await auditImpersonationEnd(
      db,
      session,
      { path: "/get-session", headers: headers() },
      new Date("2026-11-28T13:00:01Z"),
    );
    expect(adminRows[0]).toMatchObject({
      action: "impersonation_expired",
      ipAddress: null,
    });
  });

  it("end: ignores sessions that are not impersonation", async () => {
    const { db, adminRows } = fakeDb({});
    await auditImpersonationEnd(db, { ...session, impersonatedBy: null }, null);
    expect(adminRows).toEqual([]);
  });

  it("impersonationEndAction compares with the expiry", () => {
    expect(impersonationEndAction(session, now)).toBe("impersonation_stopped");
    expect(
      impersonationEndAction({ expiresAt: "2026-11-28T11:59:59Z" }, now),
    ).toBe("impersonation_expired");
  });

  it("the sweep logs each expired session once", async () => {
    const expiredSession = {
      ...session,
      expiresAt: new Date("2026-11-28T11:00:00Z"),
    };
    const { db, adminRows } = fakeDb({
      expiredSessions: [expiredSession],
      startedSessions: ["sess-1"],
    });
    expect(await sweepExpiredImpersonations(db, now)).toBe(1);
    expect(await sweepExpiredImpersonations(db, now)).toBe(0);
    expect(adminRows).toHaveLength(1);
    expect(adminRows[0]).toMatchObject({
      adminUserId: "admin-1",
      action: "impersonation_expired",
      targetUserId: "user-9",
    });
  });

  it("start: a failed audit write throws", async () => {
    const { db } = fakeDb({ failAdminInserts: 1 });
    await expect(
      auditImpersonationStart(db, session, headers("Ticket 42")),
    ).rejects.toThrow("audit insert failed");
  });

  it("the sweep keeps the sessions when an audit write fails, and logs them next run", async () => {
    const expiredSession = {
      ...session,
      expiresAt: new Date("2026-11-28T11:00:00Z"),
    };
    const { db, adminRows } = fakeDb({
      expiredSessions: [expiredSession, { ...expiredSession, id: "sess-2" }],
      startedSessions: ["sess-1", "sess-2"],
      failAdminInserts: 1,
    });
    await expect(sweepExpiredImpersonations(db, now)).rejects.toThrow();
    expect(adminRows).toHaveLength(0);
    expect(await sweepExpiredImpersonations(db, now)).toBe(2);
    expect(adminRows.map((r) => (r.details as Row).sessionId)).toEqual([
      "sess-1",
      "sess-2",
    ]);
  });

  it("a session revoked by the user is logged as stopped, naming the user", async () => {
    const { db, adminRows } = fakeDb({
      expiredSessions: [session],
      startedSessions: ["sess-1"],
    });
    const deleted = await deleteSessionsWithAudit(
      db,
      undefined,
      { path: "trpc:security.revokeSession", endedBy: "user-9" },
      now,
    );
    expect(deleted).toBe(1);
    expect(adminRows[0]).toMatchObject({
      adminUserId: "admin-1",
      action: "impersonation_stopped",
      targetUserId: "user-9",
      ipAddress: null,
      details: { via: "trpc:security.revokeSession", endedBy: "user-9" },
    });
  });

  it("start hook: logs the created session, admin and org rows", async () => {
    const { db, adminRows, orgRows, sessionRows } = fakeDb({
      memberships: ["o1"],
      expiredSessions: [session],
    });
    await recordImpersonationStart(db, session, headers("Ticket 42"));
    expect(adminRows).toEqual([
      expect.objectContaining({
        action: "impersonate_user",
        details: expect.objectContaining({ sessionId: "sess-1" }),
      }),
    ]);
    expect(orgRows).toHaveLength(1);
    expect(sessionRows()).toEqual([session]);
  });

  it("start hook: a failed audit write removes the new session and throws", async () => {
    const { db, adminRows, sessionRows } = fakeDb({
      expiredSessions: [session],
      failAdminInserts: 1,
    });
    await expect(
      recordImpersonationStart(db, session, headers("Ticket 42")),
    ).rejects.toThrow("audit insert failed");
    expect(adminRows).toEqual([]);
    expect(sessionRows()).toEqual([]);
  });

  it("start hook: ignores sessions that are not impersonation", async () => {
    const plain = { ...session, impersonatedBy: null };
    const { db, adminRows, sessionRows } = fakeDb({
      expiredSessions: [plain],
    });
    await recordImpersonationStart(db, plain, headers());
    expect(adminRows).toEqual([]);
    expect(sessionRows()).toEqual([plain]);
  });

  it("delete hook: deletes and logs the end together, once", async () => {
    const { db, adminRows, sessionRows } = fakeDb({
      expiredSessions: [session],
      startedSessions: ["sess-1"],
    });
    const stop = { path: "/admin/stop-impersonating", headers: headers() };
    await endImpersonationSession(db, session, stop, now);
    expect(sessionRows()).toEqual([]);
    expect(adminRows).toEqual([
      expect.objectContaining({
        action: "impersonation_stopped",
        details: expect.objectContaining({ sessionId: "sess-1" }),
      }),
    ]);
    // A retry or a concurrent delete finds no row and logs nothing more.
    await endImpersonationSession(db, session, stop, now);
    expect(adminRows).toHaveLength(1);
  });

  it("delete hook: a failed audit write keeps the session and logs no end", async () => {
    const { db, adminRows, sessionRows } = fakeDb({
      expiredSessions: [session],
      startedSessions: ["sess-1"],
      failAdminInserts: 1,
    });
    await expect(
      endImpersonationSession(db, session, { path: "/sign-out" }, now),
    ).rejects.toThrow("audit insert failed");
    expect(sessionRows()).toEqual([session]);
    expect(adminRows).toEqual([]);
    // The next attempt deletes it and logs the end.
    await endImpersonationSession(db, session, { path: "/sign-out" }, now);
    expect(sessionRows()).toEqual([]);
    expect(adminRows).toHaveLength(1);
  });

  it("revoking ordinary sessions writes no audit row", async () => {
    const { db, adminRows } = fakeDb({
      expiredSessions: [{ ...session, impersonatedBy: null }],
    });
    expect(
      await deleteSessionsWithAudit(db, undefined, { endedBy: "user-9" }, now),
    ).toBe(1);
    expect(adminRows).toEqual([]);
  });

  const revoke = { path: "trpc:security.revokeSession", endedBy: "user-9" };

  it("a revoke that beats the start: no start, no end, no cookie", async () => {
    // The user revokes the new session between Better Auth's insert and
    // the start hook. The hook's locked read finds no row and throws, so
    // Better Auth hands out no cookie; the revoke logged no end, because
    // the start was never logged.
    const { db, adminRows, sessionRows } = fakeDb({
      expiredSessions: [session],
    });
    expect(await deleteSessionsWithAudit(db, undefined, revoke, now)).toBe(1);
    await expect(
      recordImpersonationStart(db, session, headers("Ticket 42")),
    ).rejects.toBeInstanceOf(ImpersonationSessionGoneError);
    expect(adminRows).toEqual([]);
    expect(sessionRows()).toEqual([]);
  });

  it("a revoke after the start logs its end after the start", async () => {
    const { db, adminRows } = fakeDb({ expiredSessions: [session] });
    await recordImpersonationStart(db, session, headers("Ticket 42"));
    await deleteSessionsWithAudit(db, undefined, revoke, now);
    expect(adminRows.map((r) => r.action)).toEqual([
      "impersonate_user",
      "impersonation_stopped",
    ]);
  });

  it("a session whose start was never logged is swept without an end row", async () => {
    // Left behind when both the start audit and its cleanup failed.
    const { db, adminRows, sessionRows } = fakeDb({
      expiredSessions: [
        { ...session, expiresAt: new Date("2026-11-28T11:00:00Z") },
      ],
    });
    expect(await sweepExpiredImpersonations(db, now)).toBe(1);
    expect(sessionRows()).toEqual([]);
    expect(adminRows).toEqual([]);
  });

  it("only Stop skips Better Auth's own delete", () => {
    expect(skipsBetterAuthDelete("/admin/stop-impersonating")).toBe(true);
    for (const path of [
      "/sign-out",
      "/revoke-session",
      "/revoke-sessions",
      "/revoke-other-sessions",
      "/admin/revoke-user-sessions",
      "/admin/ban-user",
      "/get-session",
      null,
      undefined,
    ]) {
      expect(skipsBetterAuthDelete(path)).toBe(false);
    }
  });
});

describe("delete hook through Better Auth's getWithHooks", () => {
  // The installed better-auth's own hook runner (deleteSession and
  // deleteUserSessions use these), with a fake adapter, so an upgrade that
  // changes what `false` means fails here.
  const session = {
    id: "sess-1",
    token: "tok-1",
    userId: "user-9",
    impersonatedBy: "admin-1",
    expiresAt: new Date(Date.now() + 3_600_000),
  };
  const plain = {
    ...session,
    id: "sess-2",
    token: "tok-2",
    impersonatedBy: null,
  };

  function hooked(rows: Row[], startedSessions: string[]) {
    const fake = fakeDb({ expiredSessions: [session], startedSessions });
    const calls = { delete: 0, deleteMany: 0 };
    const adapter = {
      findMany: async () => rows,
      // Better Auth's redundant DELETE after the hook fails.
      delete: async () => {
        calls.delete++;
        throw new Error("redundant delete failed");
      },
      deleteMany: async () => {
        calls.deleteMany++;
        return rows.length;
      },
    };
    const hooks = {
      session: {
        delete: {
          before: (s: Row, c: unknown) =>
            onImpersonationSessionDelete(
              fake.db,
              s as unknown as typeof session,
              c as { path?: string },
            ),
        },
      },
    };
    const runner = getWithHooks(
      adapter as never,
      { options: {}, hooks: [{ source: "user", hooks }] } as never,
    );
    return { ...fake, calls, runner };
  }
  const onPath = <T>(path: string, fn: () => Promise<T>) =>
    runWithEndpointContext(
      { path, headers: headers() } as unknown as Parameters<
        typeof runWithEndpointContext
      >[0],
      fn,
    );
  const byToken = [{ field: "token", value: "tok-1" }];

  it("Stop: ends and logs the session, and skips Better Auth's DELETE", async () => {
    const { runner, calls, adminRows, sessionRows } = hooked(
      [session],
      ["sess-1"],
    );
    // A failing redundant DELETE would fail Stop before the admin's cookie
    // is restored; it is not run at all.
    await expect(
      onPath("/admin/stop-impersonating", () =>
        runner.deleteWithHooks(byToken as never, "session", undefined),
      ),
    ).resolves.toBeNull();
    expect(calls.delete).toBe(0);
    expect(sessionRows()).toEqual([]);
    expect(adminRows).toEqual([
      expect.objectContaining({
        action: "impersonation_stopped",
        details: expect.objectContaining({
          via: "/admin/stop-impersonating",
        }),
      }),
    ]);
  });

  it("sign-out: Better Auth's own delete still runs", async () => {
    const { runner, calls } = hooked([session], ["sess-1"]);
    await expect(
      onPath("/sign-out", () =>
        runner.deleteWithHooks(byToken as never, "session", undefined),
      ),
    ).rejects.toThrow("redundant delete failed");
    expect(calls.delete).toBe(1);
  });

  it("revoking all sessions still deletes every session in one call", async () => {
    const { runner, calls, adminRows } = hooked([session, plain], ["sess-1"]);
    await onPath("/revoke-sessions", () =>
      runner.deleteManyWithHooks(
        [{ field: "userId", value: "user-9" }] as never,
        "session",
        undefined,
      ),
    );
    expect(calls.deleteMany).toBe(1);
    expect(adminRows.map((r) => r.action)).toEqual(["impersonation_stopped"]);
  });
});
