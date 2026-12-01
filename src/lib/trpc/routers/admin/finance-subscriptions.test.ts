/**
 * #1371: finance reads only the subscription columns it needs (never store
 * purchase tokens) and shares one subscription query per HTTP request.
 */
import { describe, expect, it, vi } from "vitest";
import { subscriptions } from "@/lib/db/schema";
import { createRequestMemo } from "../../request-memo";

vi.mock("../../trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context<Record<string, unknown>>().create();
  return {
    router: t.router,
    adminProcedure: t.procedure,
    supporterProcedure: t.procedure,
  };
});
vi.mock("./shared", () => ({ logAdminAction: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/alunta", () => ({ alunta: {} }));

const { adminFinanceRouter, FINANCE_SUBSCRIPTION_COLUMNS } = await import(
  "./finance"
);

const SECRET_COLUMNS = [
  "storePurchaseToken",
  "storeOriginalTransactionId",
  "stripeCustomerId",
  "stripeSubscriptionId",
  "aluntaCustomerId",
  "aluntaSubscriptionId",
  "aluntaPlanId",
  "promoCode",
] as const;

function fakeDb(rows: unknown[]) {
  const select = vi.fn((_columns?: unknown) => ({
    from: () => ({
      innerJoin: () => ({
        leftJoin: () => ({ where: async () => rows }),
      }),
    }),
  }));
  return { db: { select }, select };
}

describe("finance subscription query", () => {
  it("selects no store tokens or provider ids", () => {
    for (const key of SECRET_COLUMNS) {
      expect(subscriptions).toHaveProperty(key);
      expect(FINANCE_SUBSCRIPTION_COLUMNS).not.toHaveProperty(key);
    }
  });

  it("runs one query for all finance procedures in the same request", async () => {
    const { db, select } = fakeDb([
      {
        id: "s1",
        userId: "u1",
        organizationId: null,
        billingCycle: "monthly",
        status: "active",
        isTrial: false,
        trialEndsAt: new Date("2026-01-01T00:00:00Z"),
        currentPeriodStart: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        foundingTier: null,
        discountPercent: 0,
        discountExpiresAt: null,
        pastDueSince: null,
        seatCount: 1,
        planTier: "solo",
        storeProvider: null,
        storeStatus: null,
        hasStripeSubscription: false,
        billingBrand: "timetrack",
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    ]);
    const memo = createRequestMemo();
    const caller = adminFinanceRouter.createCaller({
      db,
      memo,
      session: { user: { id: "admin" } },
      headers: new Headers(),
    } as never);

    const [overview, breakdown] = await Promise.all([
      caller.getFinanceOverview(),
      caller.getSubscriptionBreakdown(),
    ]);
    await caller.getMrrHistory({ monthsBack: 3 });

    expect(select).toHaveBeenCalledTimes(1);
    const columns = select.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(columns).sort()).toEqual(
      Object.keys(FINANCE_SUBSCRIPTION_COLUMNS).sort(),
    );
    expect(overview).toBeTruthy();
    expect(breakdown).toBeTruthy();
  });

  it("queries again for another request, test-account or brand filter", async () => {
    const { db, select } = fakeDb([]);
    const ctx = (memo = createRequestMemo()) =>
      ({
        db,
        memo,
        session: { user: { id: "admin" } },
        headers: new Headers(),
      }) as never;
    const memo = createRequestMemo();
    await adminFinanceRouter.createCaller(ctx(memo)).getFinanceOverview();
    await adminFinanceRouter
      .createCaller(ctx(memo))
      .getFinanceOverview({ includeTestAccounts: true });
    await adminFinanceRouter
      .createCaller(ctx(memo))
      .getFinanceOverview({ brand: "timewren" });
    await adminFinanceRouter
      .createCaller(ctx(memo))
      .getFinanceOverview({ brand: "all" });
    await adminFinanceRouter.createCaller(ctx()).getFinanceOverview();
    expect(select).toHaveBeenCalledTimes(4);
  });
});
