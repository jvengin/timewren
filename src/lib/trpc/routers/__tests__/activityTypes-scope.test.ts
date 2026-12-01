import { TRPCError } from "@trpc/server";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

// Procedure-baserne testes andetsteds; her gælder det routerens egen
// org-scoping (#1418).
vi.mock("../../trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.create();
  return {
    router: t.router,
    protectedProcedure: t.procedure,
    subscribedOrgAdminProcedure: t.procedure,
  };
});
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/org-audit", () => ({
  auditDiff: () => ({}),
  pickAuditFields: () => ({}),
  logOrgAudit: async () => undefined,
}));

import { activityTypesRouter } from "../activityTypes";

const render = (where: unknown) =>
  new PgDialect().sqlToQuery(where as SQL).params;

function ctx(orgId: string | null, db: unknown) {
  return {
    db,
    orgId,
    session: { user: { id: "user-a" } },
  } as never;
}

describe("activityTypes-routeren (alle konti)", () => {
  it("lister kun den aktive organisations typer", async () => {
    const findMany = vi.fn(async () => []);
    const caller = activityTypesRouter.createCaller(
      ctx("org-a", { query: { activityTypes: { findMany } } }),
    );
    await caller.list();
    const [[{ where }]] = findMany.mock.calls as unknown as [
      [{ where: unknown }],
    ];
    expect(render(where)).toContain("org-a");
  });

  it("vælgerens tilladt-lister joines på organisationen", async () => {
    const where = vi.fn(async () => []);
    const select = vi.fn(() => ({
      from: () => ({ innerJoin: () => ({ where }) }),
    }));
    const caller = activityTypesRouter.createCaller(
      ctx("org-a", {
        query: { activityTypes: { findMany: async () => [] } },
        select,
      }),
    );
    await expect(caller.picker()).resolves.toEqual({
      types: [],
      allowedByProject: {},
    });
    const [[condition]] = where.mock.calls as unknown as [[unknown]];
    expect(render(condition)).toContain("org-a");
  });

  it("afviser uden aktiv organisation", async () => {
    const caller = activityTypesRouter.createCaller(ctx(null, {}));
    const err = await caller.list().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe("FORBIDDEN");
  });

  it("kan ikke arkivere en anden orgs type", async () => {
    const transaction = vi.fn();
    const caller = activityTypesRouter.createCaller(
      ctx("org-a", {
        query: {
          activityTypes: {
            // Ignorerer where: returnerer typen uanset org
            findFirst: async () => ({
              id: "44444444-4444-4444-8444-444444444444",
              organizationId: "org-b",
              name: "Bogføring",
              isArchived: false,
            }),
          },
        },
        transaction,
      }),
    );
    const err = await caller
      .archive({ id: "44444444-4444-4444-8444-444444444444" })
      .catch((e: unknown) => e);
    expect((err as TRPCError).code).toBe("NOT_FOUND");
    expect(transaction).not.toHaveBeenCalled();
  });
});
