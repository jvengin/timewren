/**
 * INTEGRATION: getTodayActions through the real supporter and admin
 * procedures (no mocked middleware). Trials ending and past-due accounts are
 * billing data with names, admin-only like listTrials; a supporter gets the
 * counts but never the lists, and a plain user is refused.
 *
 * Runs only with TEST_DATABASE_URL set.
 */

import { drizzle } from "drizzle-orm/postgres-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/db/index", () => ({ db: {} }));
vi.mock("@sentry/nextjs", () => ({
  setUser: vi.fn(),
  setTag: vi.fn(),
  startSpan: vi.fn((_o: unknown, fn: () => unknown) => fn()),
  captureException: vi.fn(),
  withScope: vi.fn((_: unknown, fn: (s: unknown) => unknown) => fn({})),
}));

import * as schema from "@/lib/db/schema";
import {
  connectTestDb,
  isolatedTestDatabase,
  testPostgres,
} from "@/test/test-db";
import { adminTodayRouter } from "./today";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "getTodayActions per role (integration)",
  () => {
    const database = isolatedTestDatabase();
    const sql = testPostgres({ max: 1, database: database.name });
    const db = drizzle(sql, { schema });
    const callerFor = (userId: string) =>
      adminTodayRouter.createCaller({
        db,
        headers: new Headers(),
        session: { user: { id: userId } },
        orgOverride: "staff-org",
      } as never);

    beforeAll(async () => {
      await database.create();
      await connectTestDb(sql);
      await db.insert(schema.users).values([
        { id: "staff-admin", name: "A", email: "a@company.dk", role: "admin" },
        {
          id: "staff-supporter",
          name: "S",
          email: "s@company.dk",
          role: "supporter",
        },
        { id: "plain", name: "P", email: "p@company.dk", role: "user" },
        { id: "trial", name: "Trial", email: "trial@company.dk" },
        { id: "behind", name: "Behind", email: "behind@company.dk" },
      ]);
      await db
        .insert(schema.organizations)
        .values({ id: "staff-org", name: "Staff", slug: "staff-org" });
      await db.insert(schema.members).values(
        ["staff-admin", "staff-supporter", "plain"].map((userId) => ({
          id: `member-${userId}`,
          organizationId: "staff-org",
          userId,
          role: "owner",
        })),
      );
      const base = {
        billingCycle: "monthly",
        planTier: "solo",
        isTrial: false,
      } as const;
      await db.insert(schema.subscriptions).values([
        {
          ...base,
          userId: "trial",
          status: "trialing",
          isTrial: true,
          trialEndsAt: new Date(Date.now() + 2 * 86_400_000),
        },
        {
          ...base,
          userId: "behind",
          status: "past_due",
          trialEndsAt: new Date(),
          pastDueSince: new Date(Date.now() - 86_400_000),
        },
      ]);
    });

    afterAll(async () => {
      await sql.end();
      await database.drop();
    });

    it("gives an admin the trial and past-due lists", async () => {
      const today = await callerFor("staff-admin").getTodayActions();
      expect(today.trialsEnding.map((row) => row.userId)).toEqual(["trial"]);
      expect(today.pastDue.map((row) => row.userId)).toEqual(["behind"]);
    });

    it("gives a supporter the counts but no names", async () => {
      const today = await callerFor("staff-supporter").getTodayActions();
      expect(today.trialsEnding).toEqual([]);
      expect(today.pastDue).toEqual([]);
      expect(today.brands).toEqual([
        expect.objectContaining({ trialing: 1, pastDue: 1 }),
      ]);
    });

    it("refuses a plain user", async () => {
      await expect(callerFor("plain").getTodayActions()).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.not.stringContaining("organisation"),
      });
    });
  },
);
