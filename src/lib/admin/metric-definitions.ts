import { type SQL, type SQLWrapper, sql } from "drizzle-orm";
import { timeEntries, users } from "@/lib/db/schema";
import {
  excludeDemoAndTestUsers,
  excludeTestOrganization,
} from "@/lib/test-accounts";
import {
  addDaysToDateStr,
  copenhagenDayStart,
  copenhagenToday,
} from "@/lib/time/copenhagen";
import type { BrandFilter } from "./brand-filter";
import { brandCondition } from "./brand-filter-sql";

/**
 * One definition of "sign-up" and "activated" for every admin page (#1382,
 * decided 28/11-2026, see docs/admin-panel-review.md):
 *
 * - A sign-up is a new user row, counted by `users.createdAt` in
 *   Europe/Copenhagen. Demo rows and staff (admin, supporter) are never
 *   counted; test accounts only when the test-account filter is on
 *   (`signupPopulation`). The same population feeds the dashboard, the
 *   onboarding funnel and the retention cohorts.
 * - A user is activated by their first time entry within
 *   ACTIVATION_WINDOW_DAYS of signing up. With the test-account filter on,
 *   entries in test workspaces do not count, on every page.
 * - The activation rate is measured on a cohort whose window has fully
 *   closed (`activationCohort`), so every sign-up in it had the same chance.
 * - "Onboarding completed" and "has an invoice" are separate funnel steps,
 *   never called activation.
 */
export const ACTIVATION_WINDOW_DAYS = 7;

/** Length of the activation-rate cohort, in days of sign-ups. */
export const ACTIVATION_COHORT_DAYS = 30;

const DAY_MS = 86_400_000;

/**
 * Staff roles. Admin and supporter accounts are not customers, so they never
 * count as sign-ups, in the activation numbers or in the retention cohorts
 * (#1382, decided 29/11-2026), whatever the test-account filter says.
 */
export const STAFF_ROLES = ["admin", "supporter"] as const;

/** The user is not staff (`users.role`; NULL is the default role "user"). */
export function excludeStaffSql(role: SQLWrapper = users.role): SQL {
  return sql`coalesce(${role}, 'user') not in (${sql.join(
    STAFF_ROLES.map((r) => sql`${r}`),
    sql`, `,
  )})`;
}

/**
 * The sign-up population: user rows that are neither demo, test nor staff
 * accounts, optionally narrowed to one brand (`users.brand`, #1380). The
 * dashboard, the onboarding funnel and the retention cohorts all count this
 * population, so their sign-up and activation numbers agree.
 */
export function signupPopulation(
  includeTestAccounts?: boolean,
  brand?: BrandFilter,
): SQL {
  const population = sql`(${excludeDemoAndTestUsers(includeTestAccounts)} and ${excludeStaffSql()})`;
  const ofBrand = brandCondition(brand);
  return ofBrand ? sql`(${population} and ${ofBrand})` : population;
}

/**
 * Start of the window "the last `days` days" for sign-up counts: 00:00 in
 * Copenhagen on the first of `days` calendar days ending today, so "7 days"
 * is today and the six days before it.
 */
export function signupWindowStart(days: number, now: Date = new Date()): Date {
  return copenhagenDayStart(
    addDaysToDateStr(copenhagenToday(now), -(Math.max(1, days) - 1)),
  );
}

/** The user has logged at least one time entry (ever). */
export function hasTimeEntrySql(userId: SQLWrapper = users.id): SQL {
  return sql`exists (select 1 from ${timeEntries} as first_entry where first_entry.user_id = ${userId})`;
}

/**
 * Activated: a time entry was logged within the activation window. Unless
 * test accounts are included, entries in test workspaces do not count, so a
 * real user who only tried a test workspace is not activated on any page.
 */
export function activatedSql(
  includeTestAccounts?: boolean,
  userId: SQLWrapper = users.id,
  createdAt: SQLWrapper = users.createdAt,
): SQL {
  const realWorkspace = excludeTestOrganization(
    sql`first_entry.organization_id`,
    includeTestAccounts,
  );
  return sql`exists (
    select 1 from ${timeEntries} as first_entry
    where first_entry.user_id = ${userId}
      and first_entry.created_at < ${createdAt} + make_interval(days => ${ACTIVATION_WINDOW_DAYS})
      ${realWorkspace ? sql`and ${realWorkspace}` : sql``}
  )`;
}

/**
 * The activation-rate cohort: sign-ups whose window closed by `now`, from the
 * ACTIVATION_COHORT_DAYS before that. With a 7-day window and 30 days that is
 * everyone who signed up 37 to 7 days ago. Every member has had all seven
 * days, so the rate does not depend on who happened to log time early.
 */
export function activationCohort(now: Date = new Date()): {
  from: Date;
  to: Date;
} {
  const to = new Date(now.getTime() - ACTIVATION_WINDOW_DAYS * DAY_MS);
  return {
    from: new Date(to.getTime() - ACTIVATION_COHORT_DAYS * DAY_MS),
    to,
  };
}

/** `createdAt` falls inside `activationCohort(now)` (from inclusive). */
export function inActivationCohortSql(
  now: Date = new Date(),
  createdAt: SQLWrapper = users.createdAt,
): SQL {
  const { from, to } = activationCohort(now);
  return sql`(${createdAt} >= ${from.toISOString()} and ${createdAt} < ${to.toISOString()})`;
}
