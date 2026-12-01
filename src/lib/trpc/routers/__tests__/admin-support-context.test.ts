import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/db/index", () => ({ db: {} }));
vi.mock("@/lib/auth/active-org", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/active-org")>()),
  resolveActiveOrgId: async () => null,
  resolveRequestedOrgId: async () => null,
}));
vi.mock("@/lib/auth", () => ({ authForBrand: vi.fn() }));

import { router } from "../../trpc";
import { adminUsersRouter } from "../admin/users";

const testRouter = router({ admin: adminUsersRouter });

type Rows = Record<string, Record<string, unknown>[]>;

function context(role: string, rows: Rows = {}) {
  const audit = vi.fn();
  const findFirst = vi.fn(
    async ({ columns }: { columns: { role?: boolean } }) =>
      columns.role ? { role } : { id: "target", brand: "timewren" },
  );
  const subscription = vi.fn(async ({ where }: { where: SQL }) => {
    const { params } = new PgDialect().sqlToQuery(where);
    return params.includes("team")
      ? { stripeSubscriptionId: "private-id", status: "active" }
      : { status: "active" };
  });
  const openFindings = [
    { severity: "warning", count: 2 },
    { severity: "critical", count: 1 },
  ];
  const select = vi.fn((fields: Record<string, unknown>) => ({
    from: () => {
      const result = rows[Object.keys(fields).join(",")] ?? [];
      const chain = Object.assign(Promise.resolve(result), {
        innerJoin: () => chain,
        where: () => chain,
        orderBy: () => chain,
        groupBy: () => Promise.resolve(openFindings),
        limit: () => Promise.resolve(result),
      });
      return chain;
    },
  }));
  const caller = testRouter.createCaller({
    session: { user: { id: "staff", role: "admin" } } as never,
    db: {
      query: {
        users: { findFirst },
        members: { findFirst: async () => ({ organizationId: "team" }) },
        subscriptions: { findFirst: subscription },
      },
      select,
      insert: () => ({ values: audit }),
    } as never,
    headers: null,
  });
  return { caller, select, audit, subscription };
}

it("rejects a plain user before loading target records", async () => {
  const { caller, select } = context("user");
  await expect(
    caller.admin.getUserSupportContext({ userId: "target" }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(select).not.toHaveBeenCalled();
});

it("allowlists context fields for a supporter and audits the read", async () => {
  const { caller, select, audit, subscription } = context("supporter");
  await expect(
    caller.admin.getUserSupportContext({ userId: "target" }),
  ).resolves.toEqual({
    subscription: { source: "stripe", status: "active" },
    organizations: [],
    devices: [],
    tickets: [],
    findingSummary: { openCount: 3, highestSeverity: "critical" },
    findings: null,
  });
  // A supporter gets only the finding summary columns: no detector, details,
  // observation times or individual findings.
  expect(select.mock.calls.map(([fields]) => Object.keys(fields))).toEqual([
    ["id", "name", "role"],
    ["id", "deviceName", "os", "lastSyncAt"],
    ["id", "subject", "status", "updatedAt"],
    ["severity", "count"],
  ]);
  expect(subscription).toHaveBeenCalledTimes(1);
  expect(audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "view_user_for_support",
      targetUserId: "target",
    }),
  );
});

const freeTextRows: Rows = {
  "id,name,role": [{ id: "org", name: "kunde@firma.dk", role: "owner" }],
  "id,deviceName,os,lastSyncAt": [
    { id: "dev", deviceName: "anna@firma.dk MacBook", os: "macos" },
  ],
  "id,subject,status,updatedAt": [
    { id: "t1", subject: "Faktura til bo@kunde.dk fejler", status: "open" },
  ],
};

it("masks email addresses in free text for a supporter", async () => {
  const { caller } = context("supporter", freeTextRows);
  const result = await caller.admin.getUserSupportContext({ userId: "target" });
  expect(result?.organizations).toEqual([
    { id: "org", name: "…@firma.dk", role: "owner" },
  ]);
  expect(result?.devices).toEqual([
    { id: "dev", deviceName: "…@firma.dk MacBook", os: "macos" },
  ]);
  expect(result?.tickets).toEqual([
    { id: "t1", subject: "Faktura til …@kunde.dk fejler", status: "open" },
  ]);
});

it("shows free text unmasked to an admin", async () => {
  const { caller } = context("admin", freeTextRows);
  const result = await caller.admin.getUserSupportContext({ userId: "target" });
  expect(result?.organizations[0]?.name).toBe("kunde@firma.dk");
  expect(result?.devices[0]?.deviceName).toBe("anna@firma.dk MacBook");
  expect(result?.tickets[0]?.subject).toBe("Faktura til bo@kunde.dk fejler");
});

it("loads stability findings for a database-verified admin", async () => {
  const { caller, select } = context("admin");
  await expect(
    caller.admin.getUserSupportContext({ userId: "target" }),
  ).resolves.toMatchObject({
    findingSummary: { openCount: 3, highestSeverity: "critical" },
    findings: [],
  });
  expect(
    select.mock.calls.map(([fields]) => Object.keys(fields)),
  ).toContainEqual([
    "id",
    "detector",
    "severity",
    "status",
    "lastSeen",
    "count",
  ]);
});
