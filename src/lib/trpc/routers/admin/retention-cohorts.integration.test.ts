/**
 * #1372 against real Postgres: getUserRetentionCohorts in one query without
 * demo accounts, and getCohortRetention with a bounded time-entry scan.
 */
import type { inferRouterContext } from "@trpc/server";
import { and, count, sql as drizzleSql, eq, gte, lt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { cohortMonths } from "@/lib/admin/retention-cohorts";
import * as schema from "@/lib/db/schema";
import {
  addMonthsToDateStr,
  copenhagenToday,
  monthStartDateStr,
} from "@/lib/time/copenhagen";
import {
  connectTestDb,
  isolatedTestDatabase,
  testPostgres,
} from "@/test/test-db";
import { adminAnalyticsRouter } from "./analytics";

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

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "admin retention cohorts",
  () => {
    const database = isolatedTestDatabase();
    const sql = testPostgres({ max: 1, database: database.name });
    const db = drizzle(sql, { schema });
    type Context = inferRouterContext<typeof adminAnalyticsRouter>;
    const caller = adminAnalyticsRouter.createCaller({
      db,
      session: { user: { id: "admin" } },
      headers: new Headers(),
    } as unknown as Context);

    // Six Danish months, index 5 is the current one.
    const months = cohortMonths(copenhagenToday(), 6);
    /** Two days into month `idx` (or before the window for negative idx). */
    const inMonth = (idx: number) =>
      new Date(
        months[0].start.getTime() + 2 * 86_400_000 + idx * 31 * 86_400_000,
      );
    const at = (idx: number) =>
      new Date(months[idx].start.getTime() + 2 * 86_400_000);

    beforeAll(async () => {
      await database.create();
      await connectTestDb(sql);
      const user = (id: string, createdAt: Date, isDemo = false) => ({
        id,
        name: id,
        email: `${id}@example.invalid`,
        createdAt,
        isDemo,
      });
      await db
        .insert(schema.users)
        .values([
          user("a", at(2)),
          user("b", at(2)),
          user("demo", at(2), true),
          user("c", at(4)),
          user("old", inMonth(-3)),
        ]);
      let n = 0;
      const session = (userId: string, createdAt: Date) => ({
        id: `s${++n}`,
        userId,
        token: `t${n}`,
        expiresAt: new Date(Date.now() + 86_400_000),
        createdAt,
      });
      await db.insert(schema.sessions).values([
        session("a", at(3)),
        session("a", at(5)),
        session("b", at(4)),
        // The demo account is active in month 3: the old query counted it.
        session("demo", at(3)),
        session("c", at(5)),
        session("c", new Date(at(5).getTime() + 3_600_000)),
        session("old", at(3)),
      ]);
      const entry = (userId: string, date: Date) => ({
        userId,
        hours: "1",
        date,
      });
      await db
        .insert(schema.timeEntries)
        .values([
          entry("a", at(2)),
          entry("a", at(4)),
          entry("b", at(3)),
          entry("c", at(5)),
          entry("old", at(3)),
          entry("old", inMonth(-3)),
          entry("demo", at(3)),
        ]);
    });

    afterAll(async () => {
      await sql.end();
      await database.drop();
    });

    /** The pre-#1372 algorithm: one query per cohort and month, no demo filter. */
    async function legacyCohorts() {
      const out: Array<{ signupCount: number; retention: number[] }> = [];
      for (let idx = 0; idx < months.length; idx++) {
        const { start, end } = months[idx];
        const [{ value }] = await db
          .select({ value: count() })
          .from(schema.users)
          .where(
            and(
              gte(schema.users.createdAt, start),
              lt(schema.users.createdAt, end),
            ),
          );
        const signupCount = Number(value);
        const retention: number[] = [];
        if (signupCount > 0) {
          for (
            let m = idx + 1;
            m <= Math.min(idx + 5, months.length - 1);
            m++
          ) {
            const [{ active }] = await db
              .select({
                active: drizzleSql<number>`count(distinct ${schema.sessions.userId})`,
              })
              .from(schema.sessions)
              .innerJoin(
                schema.users,
                eq(schema.sessions.userId, schema.users.id),
              )
              .where(
                and(
                  gte(schema.sessions.createdAt, months[m].start),
                  lt(schema.sessions.createdAt, months[m].end),
                  gte(schema.users.createdAt, start),
                  lt(schema.users.createdAt, end),
                ),
              );
            retention.push(Number(active));
          }
        }
        out.push({ signupCount, retention });
      }
      return out;
    }

    it("counts cohorts and later activity without demo accounts", async () => {
      const result = await caller.getUserRetentionCohorts({
        months: 6,
        includeTestAccounts: true,
      });
      expect(result.map((c) => c.cohortMonth)).toEqual(
        months.map((m) => m.label),
      );
      expect(result[2]).toEqual({
        cohortMonth: months[2].label,
        signupCount: 2,
        // month 3: a (demo excluded), month 4: b, month 5: a
        retention: [1, 1, 1],
      });
      // c has two sessions in month 5 but counts once
      expect(result[4]).toMatchObject({ signupCount: 1, retention: [1] });
      expect(result[5]).toMatchObject({ signupCount: 0, retention: [] });
      expect(result[0]).toMatchObject({ signupCount: 0, retention: [] });

      // The old math counted the demo account in both numbers.
      const legacy = await legacyCohorts();
      expect(legacy[2]).toEqual({ signupCount: 3, retention: [2, 1, 1] });
      expect(legacy[4]).toEqual({ signupCount: 1, retention: [1] });
    });

    it("bounds getCohortRetention without changing its result", async () => {
      const result = await caller.getCohortRetention({
        months: 3,
        includeTestAccounts: true,
      });
      const cutoff = addMonthsToDateStr(
        monthStartDateStr(copenhagenToday()),
        -3,
      );
      // The SQL before #1372, activity over every time entry (without its
      // HAVING, which Postgres rejected): same active counts per offset.
      const legacyRows = (await db.execute(drizzleSql`
      WITH cohorts AS (
        SELECT id, date_trunc('month', (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Copenhagen')) AS cohort_month
        FROM "user"
        WHERE role = 'user' AND (is_demo IS NULL OR is_demo = false)
          AND date_trunc('month', (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Copenhagen')) >= ${cutoff}::date
      ),
      activity AS (
        SELECT user_id, date_trunc('month', date) AS activity_month
        FROM time_entries GROUP BY user_id, date_trunc('month', date)
      )
      SELECT to_char(c.cohort_month, 'YYYY-MM') AS cohort,
        (EXTRACT(YEAR FROM age(a.activity_month, c.cohort_month)) * 12
         + EXTRACT(MONTH FROM age(a.activity_month, c.cohort_month)))::int AS month_offset,
        COUNT(DISTINCT c.id) FILTER (WHERE a.user_id IS NOT NULL)::int AS active_count,
        COUNT(DISTINCT c.id)::int AS cohort_size
      FROM cohorts c
      LEFT JOIN activity a ON a.user_id = c.id AND a.activity_month >= c.cohort_month
      GROUP BY cohort, month_offset
      ORDER BY cohort, month_offset
    `)) as unknown as Array<{
        cohort: string;
        month_offset: number | null;
        active_count: number;
        cohort_size: number;
      }>;
      const flat = result.cohorts.flatMap((c) =>
        c.retention.map((r) => [c.month, r.monthOffset, r.activeCount]),
      );
      expect(flat).toEqual(
        legacyRows
          .filter((r) => r.month_offset !== null && r.month_offset >= 0)
          .map((r) => [r.cohort, r.month_offset, r.active_count]),
      );
      // a and b sign up in month 2, c in month 4; demo and old are not cohorts.
      expect(
        Object.fromEntries(result.cohorts.map((c) => [c.month, c.cohortSize])),
      ).toEqual({ [months[2].label]: 2, [months[4].label]: 1 });
      // a logs time in month 2 and 4, b in 3: offsets 0, 1 and 2 are active.
      expect(flat).toEqual([
        [months[2].label, 0, 1],
        [months[2].label, 1, 1],
        [months[2].label, 2, 1],
        [months[4].label, 1, 1],
      ]);
      // Percentages use the whole cohort: 1 of 2, not 1 of 1.
      expect(result.cohorts[0].retention[0].percentage).toBe(50);
    });
  },
);
