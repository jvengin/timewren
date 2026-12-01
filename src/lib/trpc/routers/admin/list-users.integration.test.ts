/**
 * admin.listUsers (#1369) against real Postgres: counts and last activity
 * per user are computed for the page only, and match the old whole-table
 * GROUP BY query for every sort.
 */
import type { inferRouterContext } from "@trpc/server";
import { sql as drizzleSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import {
  connectTestDb,
  isolatedTestDatabase,
  testPostgres,
} from "@/test/test-db";
import { adminUsersRouter } from "./users";

vi.mock("../../trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC
    .context<{
      db: ReturnType<typeof drizzle<typeof schema>>;
      session: { user: { id: string } };
      headers: Headers;
    }>()
    .create();
  return {
    router: t.router,
    adminProcedure: t.procedure,
    supporterProcedure: t.procedure,
  };
});
vi.mock("./shared", () => ({ logAdminAction: vi.fn() }));
// users.ts also holds mail and auth procedures; listUsers needs neither.
vi.mock("@/lib/auth", () => ({ authForBrand: vi.fn() }));
vi.mock("@/lib/resend", () => ({ resend: {}, PERSONAL_FROM_EMAIL: "" }));
// The bulk-mail escaping helper loads the app's db client, which needs
// DATABASE_URL; this file brings its own connection.
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/db/index", () => ({ db: {} }));

/** The query listUsers ran before #1369, kept as the reference. */
function legacyQuery(order: "created" | "name" | "lastActive") {
  const orderBy =
    order === "lastActive"
      ? drizzleSql`s.last_active`
      : order === "name"
        ? drizzleSql`"user".name`
        : drizzleSql`"user"."createdAt"`;
  return drizzleSql`
    SELECT "user".id,
      COALESCE(c.cnt, 0) as client_count,
      COALESCE(p.cnt, 0) as project_count,
      COALESCE(te.cnt, 0) as time_entry_count,
      s.last_active
    FROM "user"
    LEFT JOIN (SELECT user_id, COUNT(*) as cnt FROM clients GROUP BY user_id) c ON c.user_id = "user".id
    LEFT JOIN (SELECT user_id, COUNT(*) as cnt FROM projects GROUP BY user_id) p ON p.user_id = "user".id
    LEFT JOIN (SELECT user_id, COUNT(*) as cnt FROM time_entries GROUP BY user_id) te ON te.user_id = "user".id
    LEFT JOIN (SELECT "userId", MAX("createdAt") as last_active FROM session GROUP BY "userId") s ON s."userId" = "user".id
    ORDER BY ${orderBy} DESC NULLS LAST
  `;
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("admin.listUsers", () => {
  const database = isolatedTestDatabase();
  const sql = testPostgres({ max: 1, database: database.name });
  const db = drizzle(sql, { schema });
  type Context = inferRouterContext<typeof adminUsersRouter>;
  const session = { user: { id: "admin" } } as Context["session"];
  const caller = adminUsersRouter.createCaller({
    db,
    session,
    headers: new Headers(),
  } as unknown as Context);

  const day = (n: number) => new Date(Date.UTC(2026, 10, n, 12));

  beforeAll(async () => {
    await database.create();
    await connectTestDb(sql);
    // busy: many rows; quiet: nothing; mid: a little. Different counts per
    // table so a swapped column or a cross-user count shows.
    await db.insert(schema.users).values([
      {
        id: "busy",
        name: "Busy",
        email: "busy@example.invalid",
        createdAt: day(1),
      },
      {
        id: "quiet",
        name: "Quiet",
        email: "quiet@example.invalid",
        createdAt: day(3),
      },
      {
        id: "mid",
        name: "Mid",
        email: "mid@example.invalid",
        createdAt: day(2),
      },
    ]);
    const clientRows = await db
      .insert(schema.clients)
      .values([
        { userId: "busy", name: "B1" },
        { userId: "busy", name: "B2" },
        { userId: "busy", name: "B3", isArchived: true },
        { userId: "mid", name: "M1" },
      ])
      .returning({ id: schema.clients.id });
    await db.insert(schema.projects).values([
      { userId: "busy", name: "BP1", clientId: clientRows[0].id },
      { userId: "busy", name: "BP2" },
      { userId: "mid", name: "MP1" },
      { userId: "mid", name: "MP2" },
      { userId: "mid", name: "MP3" },
    ]);
    await db.insert(schema.timeEntries).values([
      ...Array.from({ length: 7 }, () => ({
        userId: "busy",
        hours: "1",
        date: day(10),
      })),
      { userId: "mid", hours: "2", date: day(11) },
    ]);
    await db.insert(schema.sessions).values([
      {
        id: "s1",
        userId: "busy",
        token: "t1",
        expiresAt: day(30),
        createdAt: day(5),
      },
      {
        id: "s2",
        userId: "busy",
        token: "t2",
        expiresAt: day(30),
        createdAt: day(20),
      },
      {
        id: "s3",
        userId: "mid",
        token: "t3",
        expiresAt: day(30),
        createdAt: day(25),
      },
    ]);
  });

  beforeAll(async () => {
    await db.insert(schema.subscriptions).values({
      userId: "busy",
      status: "active",
      billingCycle: "monthly",
      isTrial: false,
      trialEndsAt: day(1),
    });
  });

  afterAll(async () => {
    await sql.end();
    await database.drop();
  });

  it("counts clients, projects and time entries per user", async () => {
    const { users, total } = await caller.listUsers({
      limit: 50,
      offset: 0,
      includeTestAccounts: true,
      sortBy: "name",
      sortDir: "asc",
    });
    expect(total).toBe(3);
    const byId = Object.fromEntries(users.map((u) => [u.id, u]));
    expect(byId.busy).toMatchObject({
      clientCount: 3,
      projectCount: 2,
      timeEntryCount: 7,
    });
    expect(byId.busy.lastActive?.toISOString()).toBe(day(20).toISOString());
    expect(byId.mid).toMatchObject({
      clientCount: 1,
      projectCount: 3,
      timeEntryCount: 1,
    });
    expect(byId.mid.lastActive?.toISOString()).toBe(day(25).toISOString());
    expect(byId.quiet).toMatchObject({
      clientCount: 0,
      projectCount: 0,
      timeEntryCount: 0,
      lastActive: null,
    });
    expect(users.map((u) => u.name)).toEqual(["Busy", "Mid", "Quiet"]);
  });

  it("keeps the output shape", async () => {
    const { users } = await caller.listUsers({
      limit: 1,
      offset: 0,
      includeTestAccounts: true,
      sortBy: "created",
      sortDir: "desc",
    });
    expect(Object.keys(users[0]).sort()).toEqual(
      [
        "clientCount",
        "createdAt",
        "flaggedAt",
        "flaggedReason",
        "foundingTier",
        "id",
        "isDemo",
        "isFlagged",
        "lastActive",
        "name",
        "onboardingCompleted",
        "projectCount",
        "role",
        "timeEntryCount",
      ].sort(),
    );
    expect(users[0].createdAt).toBeInstanceOf(Date);
  });

  it.each(["created", "name", "lastActive"] as const)(
    "matches the old whole-table query when sorted by %s",
    async (sortBy) => {
      const { users } = await caller.listUsers({
        limit: 50,
        offset: 0,
        includeTestAccounts: true,
        sortBy,
        sortDir: "desc",
      });
      const legacy = (await db.execute(
        legacyQuery(sortBy),
      )) as unknown as Array<{
        id: string;
        client_count: string;
        project_count: string;
        time_entry_count: string;
      }>;
      expect(
        users.map((u) => [
          u.id,
          u.clientCount,
          u.projectCount,
          u.timeEntryCount,
        ]),
      ).toEqual(
        legacy.map((r) => [
          r.id,
          Number(r.client_count),
          Number(r.project_count),
          Number(r.time_entry_count),
        ]),
      );
    },
  );

  it("pages by last activity with users without sessions last", async () => {
    const page = async (offset: number) =>
      (
        await caller.listUsers({
          limit: 1,
          offset,
          includeTestAccounts: true,
          sortBy: "lastActive",
          sortDir: "desc",
        })
      ).users.map((u) => u.id);
    expect([
      ...(await page(0)),
      ...(await page(1)),
      ...(await page(2)),
    ]).toEqual(["mid", "busy", "quiet"]);
  });

  // #1370: the user list scores a page in one request.
  it("scores a page in one call, equal to the single-user score", async () => {
    const ids = ["busy", "quiet", "mid", "missing"];
    const batch = await caller.getUserHealthScores({ userIds: ids });
    expect(batch.map((b) => b.userId).sort()).toEqual(["busy", "mid", "quiet"]);
    for (const row of batch) {
      const single = await caller.getUserHealthScore({ userId: row.userId });
      expect(single).not.toBeNull();
      expect({ score: row.score, label: row.label }).toEqual({
        score: single?.score,
        label: single?.label,
      });
    }
    const busy = await caller.getUserHealthScore({ userId: "busy" });
    expect(busy?.breakdown.activation).toMatchObject({
      clients: 3,
      projects: 2,
      timeEntries: 7,
    });
    expect(busy?.breakdown.monetization.subscriptionStatus).toBe("active");
    expect(await caller.getUserHealthScore({ userId: "missing" })).toBeNull();
  });
});
