import { and, asc, count, desc, eq, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { brandFilterSchema } from "@/lib/admin/brand-filter";
import {
  brandCondition,
  subscriptionBrandSql,
} from "@/lib/admin/brand-filter-sql";
import {
  activatedSql,
  hasTimeEntrySql,
  inActivationCohortSql,
  signupPopulation,
  signupWindowStart,
} from "@/lib/admin/metric-definitions";
import {
  organizations,
  subscriptions,
  supportTickets,
  users,
} from "@/lib/db/schema";
import { excludeTestSubscription } from "@/lib/test-accounts";
import { router, supporterProcedure } from "../../trpc";

const DAY_MS = 86_400_000;
const LIST_LIMIT = 8;

/**
 * The founder's Monday-morning view (dashboard "Today"): numbers per brand and
 * short lists of people to act on. Every list is bounded and keeps demo and
 * test accounts out unless the test-account filter is on.
 *
 * Sign-ups and activation follow src/lib/admin/metric-definitions.ts: a
 * sign-up is a user row counted by Copenhagen day, and activated means the
 * first time entry came within seven days. Lists return ids and display names
 * for the admin UI only.
 */
export const adminTodayRouter = router({
  getTodayActions: supporterProcedure
    .input(
      z
        .object({
          includeTestAccounts: z.boolean().optional(),
          brand: brandFilterSchema,
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const include = input?.includeTestAccounts;
      const now = Date.now();
      const realUser = signupPopulation(include, input?.brand);
      const since7 = signupWindowStart(7, new Date(now));
      const since30 = signupWindowStart(30, new Date(now));
      const realSubscription = and(
        sql`${users.isDemo} is not true`,
        excludeTestSubscription(include),
        brandCondition(input?.brand, subscriptionBrandSql),
      );
      const hasTimeEntry = hasTimeEntrySql();

      const [
        signupsByBrand,
        activatedByBrand,
        subsByBrand,
        trialsEnding,
        notActivated,
        pastDue,
        openTickets,
      ] = await Promise.all([
        // Signups per brand, last 7 and 30 days
        ctx.db
          .select({
            brand: users.brand,
            last7: sql<number>`count(*) filter (where ${users.createdAt} >= ${since7.toISOString()})`,
            last30: count(),
          })
          .from(users)
          .where(and(realUser, gte(users.createdAt, since30)))
          .groupBy(users.brand),
        // Activation rate on a closed cohort (signed up 37 to 7 days ago):
        // everyone in it has had their full 7 days
        ctx.db
          .select({
            brand: users.brand,
            activated: sql<number>`count(*) filter (where ${activatedSql(include)})`,
            cohort: count(),
          })
          .from(users)
          .where(and(realUser, inActivationCohortSql(new Date(now))))
          .groupBy(users.brand),
        // Paying and trialing subscriptions per brand: the workspace brand,
        // else the owner's, as in finance (subscriptionBrandSql)
        ctx.db
          .select({
            brand: subscriptionBrandSql,
            active: sql<number>`count(*) filter (where ${subscriptions.status} = 'active')`,
            trialing: sql<number>`count(*) filter (where ${subscriptions.status} = 'trialing')`,
            pastDue: sql<number>`count(*) filter (where ${subscriptions.status} = 'past_due')`,
          })
          .from(subscriptions)
          .innerJoin(users, eq(subscriptions.userId, users.id))
          .leftJoin(
            organizations,
            eq(subscriptions.organizationId, organizations.id),
          )
          .where(realSubscription)
          .groupBy(subscriptionBrandSql),
        // Trials ending within 7 days
        ctx.db
          .select({
            userId: users.id,
            name: users.name,
            brand: subscriptionBrandSql,
            at: subscriptions.trialEndsAt,
            hasPaymentSetup: sql<boolean>`(${subscriptions.aluntaSubscriptionId} is not null or ${subscriptions.stripeSubscriptionId} is not null or ${subscriptions.storeProvider} is not null)`,
          })
          .from(subscriptions)
          .innerJoin(users, eq(subscriptions.userId, users.id))
          .leftJoin(
            organizations,
            eq(subscriptions.organizationId, organizations.id),
          )
          .where(
            and(
              realSubscription,
              eq(subscriptions.status, "trialing"),
              gte(subscriptions.trialEndsAt, new Date(now)),
              lte(subscriptions.trialEndsAt, new Date(now + 7 * DAY_MS)),
            ),
          )
          .orderBy(asc(subscriptions.trialEndsAt))
          .limit(LIST_LIMIT),
        // Signed up 3-14 days ago and never logged time
        ctx.db
          .select({
            userId: users.id,
            name: users.name,
            brand: users.brand,
            at: users.createdAt,
          })
          .from(users)
          .where(
            and(
              realUser,
              gte(users.createdAt, new Date(now - 14 * DAY_MS)),
              lte(users.createdAt, new Date(now - 3 * DAY_MS)),
              sql`not ${hasTimeEntry}`,
            ),
          )
          .orderBy(desc(users.createdAt))
          .limit(LIST_LIMIT),
        // Payment failed
        ctx.db
          .select({
            userId: users.id,
            name: users.name,
            brand: subscriptionBrandSql,
            at: sql<Date | null>`coalesce(${subscriptions.pastDueSince}, ${subscriptions.updatedAt})`,
          })
          .from(subscriptions)
          .innerJoin(users, eq(subscriptions.userId, users.id))
          .leftJoin(
            organizations,
            eq(subscriptions.organizationId, organizations.id),
          )
          .where(and(realSubscription, eq(subscriptions.status, "past_due")))
          .orderBy(asc(subscriptions.pastDueSince))
          .limit(LIST_LIMIT),
        ctx.db
          .select({ count: count() })
          .from(supportTickets)
          .where(eq(supportTickets.status, "open")),
      ]);

      // Who is on a trial or behind on payment is billing data, admin-only
      // like listTrials and getUserBilling; supporters get the counts.
      const billingDetail = ctx.userRole === "admin";
      return {
        brands: mergeBrandRows(signupsByBrand, activatedByBrand, subsByBrand),
        trialsEnding: billingDetail ? trialsEnding : [],
        notActivated,
        pastDue: billingDetail ? pastDue : [],
        openTickets: Number(openTickets[0]?.count ?? 0),
      };
    }),
});

export interface BrandSummary {
  brand: string;
  signups7: number;
  signups30: number;
  /** Sign-ups from 37 to 7 days ago: every one has had their 7 days. */
  activationCohort: number;
  /** Of activationCohort: logged time within 7 days of signing up. */
  activatedInCohort: number;
  active: number;
  trialing: number;
  pastDue: number;
}

/** One row per brand, sorted by size, plus nothing for brands with no data. */
export function mergeBrandRows(
  signups: { brand: string; last7: number | string; last30: number | string }[],
  activated: {
    brand: string;
    activated: number | string;
    cohort: number | string;
  }[],
  subs: {
    brand: string;
    active: number | string;
    trialing: number | string;
    pastDue: number | string;
  }[],
): BrandSummary[] {
  const byBrand = new Map<string, BrandSummary>();
  const row = (brand: string) => {
    let r = byBrand.get(brand);
    if (!r) {
      r = {
        brand,
        signups7: 0,
        signups30: 0,
        activationCohort: 0,
        activatedInCohort: 0,
        active: 0,
        trialing: 0,
        pastDue: 0,
      };
      byBrand.set(brand, r);
    }
    return r;
  };
  for (const s of signups) {
    const r = row(s.brand);
    r.signups7 = Number(s.last7);
    r.signups30 = Number(s.last30);
  }
  for (const a of activated) {
    const r = row(a.brand);
    r.activationCohort = Number(a.cohort);
    r.activatedInCohort = Number(a.activated);
  }
  for (const s of subs) {
    const r = row(s.brand);
    r.active = Number(s.active);
    r.trialing = Number(s.trialing);
    r.pastDue = Number(s.pastDue);
  }
  return [...byBrand.values()].sort(
    (a, b) => b.active + b.signups30 - (a.active + a.signups30),
  );
}
