import type { inferRouterContext } from "@trpc/server";
import { drizzle } from "drizzle-orm/postgres-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DKK_PER_EUR } from "@/lib/admin/mrr-currency";
import { SUBSCRIPTION_PRICE_MONTHLY } from "@/lib/config";
import * as schema from "@/lib/db/schema";
import {
  connectTestDb,
  isolatedTestDatabase,
  testPostgres,
} from "@/test/test-db";
import { adminAnalyticsRouter } from "./analytics";
import { adminFinanceRouter } from "./finance";
import { adminTodayRouter } from "./today";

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

/**
 * One real customer and one seeded demo user with identical activity: every
 * admin metric must count the customer and never the demo row (#1373).
 */
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "admin metric population",
  () => {
    const database = isolatedTestDatabase();
    const sql = testPostgres({ max: 1, database: database.name });
    const db = drizzle(sql, { schema });
    type Context = inferRouterContext<typeof adminAnalyticsRouter>;
    const session = { user: { id: "admin" } } as Context["session"];
    const context = { db, session, headers: new Headers() };

    beforeAll(async () => {
      await database.create();
      await connectTestDb(sql);
      await db.insert(schema.users).values([
        { id: "real", name: "Real", email: "real@company.dk" },
        { id: "demo", name: "Demo", email: "demo@company.dk", isDemo: true },
      ]);
      for (const userId of ["real", "demo"]) {
        await db.insert(schema.sessions).values({
          id: `session-${userId}`,
          userId,
          token: `token-${userId}`,
          expiresAt: new Date(Date.now() + 3600_000),
        });
        await db.insert(schema.timeEntries).values({
          userId,
          date: new Date(),
          hours: "1",
        });
        await db.insert(schema.timerStates).values({ userId, isRunning: true });
        await db.insert(schema.tasks).values({ userId, title: "Task" });
      }
    });

    afterAll(async () => {
      await sql.end();
      await database.drop();
    });

    it("keeps demo users out of usage, adoption, active and engagement metrics", async () => {
      const caller = adminAnalyticsRouter.createCaller(context);

      expect(await caller.getFeatureUsageStats()).toMatchObject({
        activeTimers: 1,
      });

      const adoption = await caller.getFeatureAdoptionRates();
      expect(adoption.find((f) => f.feature === "Tidsregistrering")).toEqual({
        feature: "Tidsregistrering",
        users: 1,
        total: 1,
      });

      expect(await caller.getActiveUserCounts({})).toMatchObject({
        dau: 1,
        mau: 1,
      });

      const engagement = await caller.getUserEngagementStats({});
      expect(engagement.map((row) => row.id)).toEqual(["real"]);
    });

    it("keeps demo users out even when test accounts are included", async () => {
      const caller = adminAnalyticsRouter.createCaller(context);
      expect(
        (await caller.getActiveUserCounts({ includeTestAccounts: true })).mau,
      ).toBe(1);
    });
  },
);

/**
 * One definition of sign-up and activation (#1382): a sign-up is a user row
 * by Copenhagen day, activated = first time entry within 7 days of signing up.
 */
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "admin sign-up and activation definitions",
  () => {
    const database = isolatedTestDatabase();
    const sql = testPostgres({ max: 1, database: database.name });
    const db = drizzle(sql, { schema });
    type Context = inferRouterContext<typeof adminTodayRouter>;
    const context = {
      db,
      session: { user: { id: "admin" } } as Context["session"],
      headers: new Headers(),
      userRole: "admin",
    } as Context;
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

    beforeAll(async () => {
      await database.create();
      await connectTestDb(sql);
      // [id, signed up days ago, first entry logged days after sign-up]
      const fixtures: [string, number, number | null][] = [
        ["quick", 20, 2], // activated, in the closed cohort
        ["late", 20, 10], // logged time, but after its 7 days
        ["idle", 20, null], // window closed, never logged time
        ["fresh", 0, null], // still inside its 7 days: not in the cohort
        ["early", 1, 0], // activated, but its window is still open
        ["old", 60, 1], // activated, outside the 30-day window
      ];
      await db.insert(schema.users).values([
        ...fixtures.map(([id, ago]) => ({
          id,
          name: id,
          email: `${id}@company.dk`,
          onboardingCompleted: true,
          createdAt: daysAgo(ago),
        })),
        // Member of a real and a test workspace, logs time only in the test one
        {
          id: "split",
          name: "split",
          email: "split@company.dk",
          onboardingCompleted: true,
          createdAt: daysAgo(10),
        },
        // is_demo is nullable: NULL is a real user on every page
        {
          id: "nulldemo",
          name: "nulldemo",
          email: "nulldemo@company.dk",
          onboardingCompleted: true,
          isDemo: null,
          createdAt: daysAgo(20),
        },
        {
          id: "demo",
          name: "Demo",
          email: "demo@company.dk",
          isDemo: true,
          createdAt: daysAgo(20),
        },
      ]);
      await db.insert(schema.organizations).values([
        { id: "real-org", name: "Real", slug: "real-org" },
        { id: "test-org", name: "Test", slug: "test-org", isTestAccount: true },
      ]);
      await db.insert(schema.members).values([
        { id: "m-real", organizationId: "real-org", userId: "split" },
        { id: "m-test", organizationId: "test-org", userId: "split" },
      ]);
      for (const [userId, ago, after] of fixtures) {
        if (after === null) continue;
        await db.insert(schema.timeEntries).values({
          userId,
          date: daysAgo(ago - after),
          hours: "1",
          createdAt: daysAgo(ago - after),
        });
      }
      await db.insert(schema.timeEntries).values([
        {
          userId: "split",
          organizationId: "test-org",
          date: daysAgo(9),
          hours: "1",
          createdAt: daysAgo(9),
        },
        {
          userId: "demo",
          date: daysAgo(19),
          hours: "1",
          createdAt: daysAgo(19),
        },
      ]);
    });

    afterAll(async () => {
      await sql.end();
      await database.drop();
    });

    it("measures the dashboard's activation rate on a closed cohort", async () => {
      const today = await adminTodayRouter
        .createCaller(context)
        .getTodayActions();
      expect(today.brands).toEqual([
        expect.objectContaining({
          brand: "timetrack",
          signups7: 2,
          signups30: 7,
          // quick, late, idle, split and nulldemo signed up 37-7 days ago;
          // fresh and early are still inside their 7 days, whatever they did
          activationCohort: 5,
          // split logged time only in a test workspace
          activatedInCohort: 1,
        }),
      ]);
    });

    it("uses the same activation step in the onboarding funnel", async () => {
      const funnel = await adminAnalyticsRouter
        .createCaller(context)
        .getOnboardingFunnel();
      expect(
        Object.fromEntries(funnel.map((step) => [step.key, step.value])),
      ).toMatchObject({
        signup: 8,
        onboarding_completed: 8,
        activated: 3,
      });
    });

    it("counts test-workspace time as activation only with test accounts, on both pages", async () => {
      const today = await adminTodayRouter
        .createCaller(context)
        .getTodayActions({ includeTestAccounts: true });
      expect(today.brands[0]?.activatedInCohort).toBe(2);
      const funnel = await adminAnalyticsRouter
        .createCaller(context)
        .getOnboardingFunnel({ includeTestAccounts: true });
      expect(funnel.find((step) => step.key === "activated")?.value).toBe(4);
    });

    it("counts the same sign-ups on growth, system stats and attribution", async () => {
      const analytics = adminAnalyticsRouter.createCaller(context);
      const growth = await analytics.getUserGrowthData({ monthsBack: 12 });
      expect(growth.reduce((sum, month) => sum + Number(month.count), 0)).toBe(
        8,
      );
      expect((await analytics.getSystemStats()).totalUsers).toBe(8);
      // Attribution counts from Copenhagen midnight 30 days back
      const attribution = await analytics.getAttributionBreakdown({
        daysBack: 30,
      });
      expect(attribution.totalSignups).toBe(7);
    });
  },
);

/**
 * Staff accounts are not customers (#1382, decided 29/11-2026): admin and
 * supporter users never count as sign-ups, in the activation numbers or in
 * the retention cohorts, on the dashboard, the funnel and the cohort pages
 * alike, also with test accounts included.
 */
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "admin metrics leave staff accounts out",
  () => {
    const database = isolatedTestDatabase();
    const sql = testPostgres({ max: 1, database: database.name });
    const db = drizzle(sql, { schema });
    type Context = inferRouterContext<typeof adminTodayRouter>;
    const context = {
      db,
      session: { user: { id: "admin" } } as Context["session"],
      headers: new Headers(),
      userRole: "admin",
    } as Context;
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

    beforeAll(async () => {
      await database.create();
      await connectTestDb(sql);
      // Identical activity: signed up 20 days ago, time on day 1, a session
      const people = [
        { id: "customer", role: "user" },
        { id: "staff-admin", role: "admin" },
        { id: "staff-supporter", role: "supporter" },
      ];
      await db.insert(schema.users).values(
        people.map(({ id, role }) => ({
          id,
          name: id,
          email: `${id}@company.dk`,
          role,
          onboardingCompleted: true,
          createdAt: daysAgo(20),
        })),
      );
      for (const { id } of people) {
        await db.insert(schema.timeEntries).values({
          userId: id,
          date: daysAgo(19),
          hours: "1",
          createdAt: daysAgo(19),
        });
        await db.insert(schema.sessions).values({
          id: `session-${id}`,
          userId: id,
          token: `token-${id}`,
          expiresAt: new Date(Date.now() + 3600_000),
          createdAt: daysAgo(19),
        });
      }
    });

    afterAll(async () => {
      await sql.end();
      await database.drop();
    });

    for (const includeTestAccounts of [false, true]) {
      it(`counts only the customer${includeTestAccounts ? " with test accounts included" : ""}`, async () => {
        const filters = { includeTestAccounts };
        const today = await adminTodayRouter
          .createCaller(context)
          .getTodayActions(filters);
        expect(today.brands).toEqual([
          expect.objectContaining({
            brand: "timetrack",
            signups30: 1,
            activationCohort: 1,
            activatedInCohort: 1,
          }),
        ]);

        const analytics = adminAnalyticsRouter.createCaller(context);
        const funnel = await analytics.getOnboardingFunnel(filters);
        expect(
          Object.fromEntries(funnel.map((step) => [step.key, step.value])),
        ).toMatchObject({ signup: 1, onboarding_completed: 1, activated: 1 });

        const signupCohorts = await analytics.getUserRetentionCohorts({
          ...filters,
          months: 3,
        });
        expect(
          signupCohorts.reduce((sum, cohort) => sum + cohort.signupCount, 0),
        ).toBe(1);

        const cohortRetention = await analytics.getCohortRetention({
          ...filters,
          months: 3,
        });
        expect(
          cohortRetention.cohorts.reduce((sum, c) => sum + c.cohortSize, 0),
        ).toBe(1);
        expect(
          cohortRetention.cohorts.flatMap((c) =>
            c.retention.map((r) => r.activeCount),
          ),
        ).toEqual([1]);

        const growth = await analytics.getUserGrowthData({
          ...filters,
          monthsBack: 3,
        });
        expect(growth.reduce((sum, m) => sum + Number(m.count), 0)).toBe(1);
      });

      it(`keeps staff's own work in the usage totals${includeTestAccounts ? " with test accounts included" : ""}`, async () => {
        // The staff rule covers sign-ups, activation and cohorts only; an
        // admin's own time entries are still platform usage
        const stats = await adminAnalyticsRouter
          .createCaller(context)
          .getSystemStats({ includeTestAccounts });
        expect(stats.totalUsers).toBe(3);
        expect(stats.totalTimeEntries).toBe(3);
      });
    }
  },
);

/**
 * MRR per currency (#1381): TimeTrack in DKK, TimeWren Cloud's Stripe
 * subscriptions in EUR, the total in DKK at the ERM II central rate.
 */
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "admin MRR per currency",
  () => {
    const database = isolatedTestDatabase();
    const sql = testPostgres({ max: 1, database: database.name });
    const db = drizzle(sql, { schema });
    type Context = inferRouterContext<typeof adminFinanceRouter>;
    const context = {
      db,
      session: { user: { id: "admin" } } as Context["session"],
      headers: new Headers(),
    } as Context;

    beforeAll(async () => {
      await database.create();
      await connectTestDb(sql);
      await db.insert(schema.users).values([
        { id: "tt", name: "TimeTrack", email: "tt@company.dk" },
        { id: "tt-legacy", name: "Legacy", email: "legacy@company.dk" },
        // A TimeTrack owner of a TimeWren workspace: the subscription bills
        // under the workspace brand on every page
        { id: "tw", name: "TimeWren", email: "tw@company.eu" },
        {
          id: "tw-user",
          name: "TimeWren user",
          email: "user@company.eu",
          brand: "timewren",
        },
      ]);
      await db.insert(schema.organizations).values([
        { id: "tt-org", name: "TT", slug: "tt-org" },
        { id: "tw-org", name: "TW", slug: "tw-org", brand: "timewren" },
      ]);
      const base = {
        billingCycle: "monthly",
        planTier: "solo",
        status: "active",
        isTrial: false,
        trialEndsAt: new Date(),
      } as const;
      await db.insert(schema.subscriptions).values([
        { ...base, userId: "tt", organizationId: "tt-org" },
        // A Stripe id from before Alunta on a TimeTrack workspace stays DKK
        {
          ...base,
          userId: "tt-legacy",
          organizationId: "tt-org",
          stripeSubscriptionId: "sub_legacy",
        },
        {
          ...base,
          userId: "tw",
          organizationId: "tw-org",
          stripeSubscriptionId: "sub_eur",
        },
      ]);
    });

    afterAll(async () => {
      await sql.end();
      await database.drop();
    });

    it("values each subscription in its currency and totals in DKK", async () => {
      const caller = adminFinanceRouter.createCaller(context);
      const overview = await caller.getFinanceOverview();
      const dkk = SUBSCRIPTION_PRICE_MONTHLY * 2;
      expect(overview.mrrByCurrency).toEqual({ DKK: dkk, EUR: 11 });
      expect(overview.dkkPerEur).toBe(DKK_PER_EUR);
      expect(overview.mrrActual).toBeCloseTo(dkk + 11 * DKK_PER_EUR, 2);

      const history = await caller.getMrrHistory({ monthsBack: 1 });
      expect(history.at(-1)).toMatchObject({
        mrrByCurrency: { DKK: dkk, EUR: 11 },
        mrr: overview.mrrActual,
      });
    });

    it("splits finance and analytics by brand (#1380)", async () => {
      const finance = adminFinanceRouter.createCaller(context);
      const wren = await finance.getFinanceOverview({ brand: "timewren" });
      expect(wren.counts.active).toBe(1);
      expect(wren.mrrByCurrency).toEqual({ DKK: 0, EUR: 11 });
      const track = await finance.getFinanceOverview({ brand: "timetrack" });
      expect(track.counts.active).toBe(2);
      expect(track.mrrByCurrency.EUR).toBe(0);
      const both = await finance.getFinanceOverview({ brand: "all" });
      expect(both.counts.active).toBe(3);
      // Alunta bills TimeTrack only
      expect(
        await finance.getAluntaRevenue({ brand: "timewren" }),
      ).toMatchObject({ totalRevenue: 0, transactionCount: 0 });

      const analytics = adminAnalyticsRouter.createCaller(context);
      const signups = async (brand?: "timetrack" | "timewren") =>
        (await analytics.getOnboardingFunnel({ brand }))[0]?.value;
      expect(await signups("timewren")).toBe(1);
      expect(await signups("timetrack")).toBe(3);
      expect(await signups()).toBe(4);
      expect(
        (await analytics.getUserGrowthData({ brand: "timewren" })).reduce(
          (sum, month) => sum + Number(month.count),
          0,
        ),
      ).toBe(1);

      // The dashboard counts subscriptions by the same brand as finance
      const today = adminTodayRouter.createCaller(context as never);
      const subscribed = async (brand: "timetrack" | "timewren") =>
        (await today.getTodayActions({ brand })).brands.map((row) => ({
          brand: row.brand,
          active: row.active,
        }));
      expect(await subscribed("timewren")).toEqual([
        { brand: "timewren", active: 1 },
      ]);
      expect(await subscribed("timetrack")).toEqual([
        expect.objectContaining({ brand: "timetrack", active: 2 }),
      ]);
    });
  },
);
