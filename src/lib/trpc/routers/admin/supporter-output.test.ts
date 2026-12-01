/**
 * #1374: the procedures a supporter can call must not hand them data they
 * are denied elsewhere. These tests call each procedure, with the same
 * rows, as an admin and as a supporter, so removing the masking from a
 * procedure fails here (the helpers have their own tests in
 * src/lib/admin/supporter-view.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminActivityLogs,
  sentEmails,
  sessions,
  users,
} from "@/lib/db/schema";

vi.mock("../../trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC
    .context<{
      db: unknown;
      session: { user: { id: string } };
      headers: Headers;
      userRole: string;
    }>()
    .create();
  return {
    router: t.router,
    adminProcedure: t.procedure,
    supporterProcedure: t.procedure,
  };
});
vi.mock("./shared", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./shared")>()),
  logAdminAction: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/auth", () => ({ authForBrand: vi.fn() }));

const { adminSearchRouter } = await import("./search");
const { adminUsersRouter } = await import("./users");
const { adminAnalyticsRouter } = await import("./analytics");

type Row = Record<string, unknown>;

/**
 * Drizzle stand-in: every chain resolves to the rows given for the table
 * in `.from()`, `db.query.<table>` to the rows given by name. Aggregate
 * selects (count, distinct template types) get a fitting single row.
 */
function fakeDb(byTable: Map<unknown, Row[]>, byQuery: Record<string, Row[]>) {
  const chain = (fields?: Row) => {
    let table: unknown;
    const resolve = (): Row[] => {
      const keys = Object.keys(fields ?? {});
      if (keys.includes("count")) {
        return keys.includes("status")
          ? [{ status: "delivered", count: 1 }]
          : [{ count: 1 }];
      }
      if (keys.length === 1 && keys[0] === "templateType") {
        return [{ templateType: "invoice" }];
      }
      return byTable.get(table) ?? [];
    };
    const proxy: unknown = new Proxy(() => {}, {
      get(_target, prop) {
        if (prop === "then") {
          return (ok: (v: Row[]) => unknown, fail: (e: unknown) => unknown) =>
            Promise.resolve(resolve()).then(ok, fail);
        }
        if (prop === "from") {
          return (t: unknown) => {
            table = t;
            return proxy;
          };
        }
        return () => proxy;
      },
    });
    return proxy;
  };
  return {
    select: (fields?: Row) => chain(fields),
    selectDistinct: (fields?: Row) => chain(fields),
    query: new Proxy(
      {},
      {
        get: (_target, name: string) => ({
          findFirst: async () => byQuery[name]?.[0],
          findMany: async () => byQuery[name] ?? [],
        }),
      },
    ),
  };
}

const createdAt = new Date("2026-11-20T10:00:00Z");

const rows = new Map<unknown, Row[]>([
  [
    sentEmails,
    [
      {
        id: "m1",
        to: "kunde@firma.dk",
        subject: "Faktura 12 til Jens",
        templateType: "invoice",
        status: "delivered",
        sentAt: createdAt,
        deliveredAt: createdAt,
        bouncedAt: null,
      },
    ],
  ],
  [
    users,
    [
      {
        id: "u1",
        name: "jens@firma.dk",
        email: "jens@firma.dk",
        role: "user",
      },
    ],
  ],
  [
    adminActivityLogs,
    [
      {
        id: "a1",
        action: "update_user",
        targetUserId: "u1",
        details: { targetEmail: "jens@firma.dk", note: "ring jens@firma.dk" },
        ipAddress: "192.0.2.7",
        userAgent: "UA",
        createdAt,
        actorId: "staff-1",
        adminId: "staff-1",
        adminName: "ada@mahope.dk",
        targetUserName: "jens@firma.dk",
      },
    ],
  ],
  [
    sessions,
    [{ id: "s1", createdAt, ipAddress: "192.0.2.8", userAgent: "UA" }],
  ],
]);

function caller<R extends { createCaller: (ctx: never) => unknown }>(
  router: R,
  userRole: "admin" | "supporter",
) {
  return router.createCaller({
    db: fakeDb(rows, {
      users: [{ id: "u1", name: "Jens", createdAt, updatedAt: createdAt }],
    }),
    session: { user: { id: "staff-1" } },
    headers: new Headers(),
    userRole,
  } as never) as ReturnType<R["createCaller"]>;
}

beforeEach(() => vi.clearAllMocks());

describe("admin.search.global", () => {
  it("admin gets the email in title and subtitle", async () => {
    const out = await caller(adminSearchRouter, "admin").global({
      query: "jens",
    });
    const user = out.find((r) => r.type === "user");
    expect(user).toMatchObject({
      title: "jens@firma.dk",
      subtitle: "jens@firma.dk",
    });
  });

  it("supporter gets no address, also when the name is the address", async () => {
    const out = await caller(adminSearchRouter, "supporter").global({
      query: "jens",
    });
    const user = out.find((r) => r.type === "user");
    expect(user).toMatchObject({ title: "…@firma.dk", subtitle: "…@firma.dk" });
    expect(JSON.stringify(user)).not.toContain("jens@");
  });
});

describe("admin.getUserTimeline", () => {
  const timeline = (role: "admin" | "supporter") =>
    caller(adminUsersRouter, role).getUserTimeline({ userId: "u1" });

  it("admin gets action details and login IPs", async () => {
    const out = JSON.stringify(await timeline("admin"));
    expect(out).toContain("jens@firma.dk");
    expect(out).toContain("192.0.2.8");
  });

  it("supporter gets masked details and no login IP", async () => {
    const events = (await timeline("supporter")) as unknown as
      | Row[]
      | {
          events: Row[];
        };
    const out = JSON.stringify(events);
    expect(out).not.toContain("jens@");
    expect(out).toContain("…@firma.dk");
    expect(out).not.toContain("192.0.2.8");
  });
});

describe("admin.getActivityLog", () => {
  const log = (role: "admin" | "supporter") =>
    caller(adminAnalyticsRouter, role).getActivityLog({});

  it("admin gets details, IP and the target's name", async () => {
    const out = await log("admin");
    expect(out.logs[0]).toMatchObject({
      ipAddress: "192.0.2.7",
      details: { targetEmail: "jens@firma.dk" },
      targetUser: { id: "u1", name: "jens@firma.dk" },
      adminName: "ada@mahope.dk",
      admin: { id: "staff-1", name: "ada@mahope.dk" },
    });
  });

  it("supporter gets masked details, no IP and a masked name", async () => {
    const out = await log("supporter");
    expect(out.logs[0]).toMatchObject({
      ipAddress: null,
      details: { targetEmail: "…@firma.dk", note: "ring …@firma.dk" },
      targetUser: { id: "u1", name: "…@firma.dk" },
      // The actor's name is masked like the target's.
      adminName: "…@mahope.dk",
      admin: { id: "staff-1", name: "…@mahope.dk" },
    });
    expect(JSON.stringify(out)).not.toContain("jens@");
    expect(JSON.stringify(out)).not.toContain("ada@");
  });
});
