import { drizzle } from "drizzle-orm/postgres-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import {
  connectTestDb,
  isolatedTestDatabase,
  testPostgres,
} from "@/test/test-db";
import { router } from "../../trpc";
import { adminModerationRouter } from "../admin/moderation";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/db/index", () => ({ db: {} }));
vi.mock("@/lib/auth/active-org", () => ({
  resolveActiveOrgId: async () => null,
  resolveRequestedOrgId: async () => null,
}));

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "admin domain ban pagination",
  () => {
    const testDb = isolatedTestDatabase();
    const client = testPostgres({ database: testDb.name, max: 1 });
    const db = drizzle(client, { schema });
    const caller = router({ admin: adminModerationRouter }).createCaller({
      session: { user: { id: "staff" } } as never,
      db,
      headers: null,
    });

    beforeAll(async () => {
      await testDb.create();
      await connectTestDb(client);
      await db.insert(schema.users).values({
        id: "staff",
        email: "staff@example.test",
        name: "Staff",
        role: "admin",
      });
      await db.insert(schema.bannedEmailDomains).values([
        { domain: "legacy.test", createdAt: new Date("2026-01-03") },
        {
          domain: "Shared.test",
          createdAt: new Date("2026-01-01"),
          reason: "old",
        },
      ]);
      await db.insert(schema.bannedDomains).values([
        {
          domain: "shared.test",
          bannedBy: "staff",
          createdAt: new Date("2026-01-04"),
          reason: "new",
        },
        {
          domain: "signup.test",
          bannedBy: "staff",
          createdAt: new Date("2026-01-02"),
        },
      ]);
    });

    afterAll(async () => {
      await client.end();
      await testDb.drop();
    });

    it("counts distinct domains across both tables before paginating", async () => {
      const first = await caller.admin.listBannedDomains({ limit: 2 });
      expect(first.total).toBe(3);
      expect(first.domains).toMatchObject([
        {
          domain: "shared.test",
          reason: "new",
          admin: { id: "staff", name: "Staff" },
        },
        { domain: "legacy.test", admin: null },
      ]);

      const second = await caller.admin.listBannedDomains({
        limit: 2,
        offset: 2,
      });
      expect(second.total).toBe(3);
      expect(second.domains).toMatchObject([{ domain: "signup.test" }]);
    });
  },
);
