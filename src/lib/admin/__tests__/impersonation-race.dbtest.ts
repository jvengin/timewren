/**
 * Impersonation start vs. a concurrent revoke, against real Postgres
 * (#1375). The start hook locks the session row, so a revoke that comes
 * while the start is being logged waits and logs its end after it; a
 * revoke that wins leaves neither a start nor an end. Runs only with
 * TT_DB_TESTS=1 and a DATABASE_URL to a throwaway database with the
 * repo's schema (see docs/testing/timer-model-tests.md).
 */
import { asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  deleteSessionsWithAudit,
  ImpersonationSessionGoneError,
  recordImpersonationStart,
} from "@/lib/admin/impersonation-audit";
import type { db as DbType } from "@/lib/db";
import * as schema from "@/lib/db/schema";

const ENABLED = process.env.TT_DB_TESTS === "1";
type Db = typeof DbType;

describe.skipIf(!ENABLED)("impersonation start vs. revoke", () => {
  const tag = `imp${Date.now().toString(36)}`;
  const admin = `${tag}_admin`;
  const user = `${tag}_user`;
  let clientA: postgres.Sql;
  let clientB: postgres.Sql;
  let dbA: Db;
  let dbB: Db;

  beforeAll(async () => {
    clientA = postgres(process.env.DATABASE_URL as string, { max: 1 });
    clientB = postgres(process.env.DATABASE_URL as string, { max: 1 });
    dbA = drizzle(clientA, { schema }) as unknown as Db;
    dbB = drizzle(clientB, { schema }) as unknown as Db;
    for (const id of [admin, user]) {
      await clientA`INSERT INTO "user" (id, email, name)
        VALUES (${id}, ${`${id}@example.invalid`}, ${id})`;
    }
  });

  afterAll(async () => {
    await clientA`DELETE FROM admin_activity_logs WHERE admin_user_id = ${admin}`;
    await clientA`DELETE FROM session WHERE "userId" = ${user}`;
    await clientA`DELETE FROM "user" WHERE id IN (${admin}, ${user})`;
    await clientA.end();
    await clientB.end();
  });

  async function newSession(id: string) {
    const session = {
      id: `${tag}_${id}`,
      userId: user,
      impersonatedBy: admin,
      expiresAt: new Date(Date.now() + 3_600_000),
    };
    await dbA.insert(schema.sessions).values({ ...session, token: session.id });
    return session;
  }

  /**
   * dbA whose start transaction pauses after taking the row lock (at the
   * target lookup) until `release` is called.
   */
  function pausingDb() {
    let locked: () => void = () => {};
    let release: () => void = () => {};
    const isLocked = new Promise<void>((r) => {
      locked = r;
    });
    const released = new Promise<void>((r) => {
      release = r;
    });
    const db = {
      delete: dbA.delete.bind(dbA),
      transaction: <T>(fn: (tx: Db) => Promise<T>) =>
        dbA.transaction((tx) => {
          const real = tx as unknown as Db;
          const query = {
            ...real.query,
            users: {
              findFirst: async (
                ...args: Parameters<Db["query"]["users"]["findFirst"]>
              ) => {
                locked();
                await released;
                return real.query.users.findFirst(...args);
              },
            },
          };
          return fn(
            new Proxy(real, {
              get: (target, prop) =>
                prop === "query" ? query : Reflect.get(target, prop, target),
            }),
          );
        }),
    } as unknown as Db;
    return { db, isLocked, release };
  }

  const logRows = (sessionId: string) =>
    dbA
      .select({
        action: schema.adminActivityLogs.action,
        details: schema.adminActivityLogs.details,
      })
      .from(schema.adminActivityLogs)
      .where(
        inArray(schema.adminActivityLogs.action, [
          "impersonate_user",
          "impersonation_stopped",
        ]),
      )
      .orderBy(asc(schema.adminActivityLogs.createdAt))
      .then((rows) =>
        rows.filter(
          (r) => (r.details as { sessionId?: string })?.sessionId === sessionId,
        ),
      );

  const revoke = { path: "trpc:security.revokeSession", endedBy: user };

  it("a revoke during the start waits and logs its end after the start", async () => {
    const session = await newSession("during");
    const { db, isLocked, release } = pausingDb();
    const start = recordImpersonationStart(db, session, null);
    await isLocked;
    let revoked = false;
    const end = deleteSessionsWithAudit(
      dbB,
      eq(schema.sessions.id, session.id),
      revoke,
    ).then((n) => {
      revoked = true;
      return n;
    });
    // The DELETE waits on the start's row lock.
    await new Promise((r) => setTimeout(r, 500));
    const waited = !revoked;
    // Release before asserting, or a failure leaves the transaction open.
    release();
    await start;
    expect(await end).toBe(1);
    expect(waited).toBe(true);
    expect((await logRows(session.id)).map((r) => r.action)).toEqual([
      "impersonate_user",
      "impersonation_stopped",
    ]);
  });

  it("a revoke before the start: the start throws, nothing is logged", async () => {
    const session = await newSession("before");
    expect(
      await deleteSessionsWithAudit(
        dbB,
        eq(schema.sessions.id, session.id),
        revoke,
      ),
    ).toBe(1);
    await expect(
      recordImpersonationStart(dbA, session, null),
    ).rejects.toBeInstanceOf(ImpersonationSessionGoneError);
    expect(await logRows(session.id)).toEqual([]);
  });
});
