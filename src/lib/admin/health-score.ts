import { count, gte, inArray, max, sql } from "drizzle-orm";
import type { db as appDb } from "@/lib/db";
import {
  calendarConnections,
  clients,
  invoices,
  projects,
  sessions,
  subscriptions,
  timeEntries,
  users,
} from "@/lib/db/schema";

/**
 * Admin health score (0-100) for a user. The scoring is a pure function of
 * {@link HealthScoreInputs}; {@link loadHealthScoreInputs} reads those
 * inputs for any number of users with a constant number of queries, so the
 * user list can score a whole page in one request (#1370).
 *
 *  - Recency: last login <7d = full points, decays to 0 at 60d
 *  - Activation: has completed onboarding + has ≥1 client/project/time entry
 *  - Monetization: subscription status + payment health
 *  - Engagement: logins in last 30d, feature adoption (integrations)
 *  - Retention risk: flagged, banned, past_due
 */
export type HealthScoreInputs = {
  emailVerified: boolean;
  onboardingCompleted: boolean;
  isFlagged: boolean;
  banned: boolean;
  hasAccountingIntegration: boolean;
  lastLoginAt: Date | null;
  loginsLast30Days: number;
  subscription: {
    status: string | null;
    trialEndsAt: Date | null;
    pastDueSince: Date | null;
  } | null;
  clients: number;
  projects: number;
  timeEntries: number;
  invoices: number;
  calendarConnections: number;
};

export function healthLabel(score: number) {
  return score >= 80
    ? "Fantastisk"
    : score >= 60
      ? "Sund"
      : score >= 40
        ? "I risiko"
        : score >= 20
          ? "Svag"
          : "Kritisk";
}

export function computeHealthScore(input: HealthScoreInputs, now: Date) {
  // ----- Recency (max 25) -----
  const lastLoginAt = input.lastLoginAt;
  const daysSinceLogin = lastLoginAt
    ? Math.floor((now.getTime() - lastLoginAt.getTime()) / (86400 * 1000))
    : Number.POSITIVE_INFINITY;
  let recency = 0;
  if (daysSinceLogin <= 7) recency = 25;
  else if (daysSinceLogin <= 14) recency = 20;
  else if (daysSinceLogin <= 30) recency = 12;
  else if (daysSinceLogin <= 60) recency = 5;

  // ----- Activation (max 25) -----
  let activation = 0;
  if (input.emailVerified) activation += 5;
  if (input.onboardingCompleted) activation += 10;
  if (input.clients > 0) activation += 3;
  if (input.projects > 0) activation += 3;
  if (input.timeEntries > 0) activation += 4;

  // ----- Monetization (max 25) -----
  const sub = input.subscription;
  let monetization = 0;
  if (sub?.status === "active") monetization = 25;
  else if (sub?.status === "trialing") monetization = 15;
  else if (sub?.status === "past_due") monetization = 5;

  // ----- Engagement (max 15) -----
  const loginCount = input.loginsLast30Days;
  let engagement = 0;
  if (loginCount >= 15) engagement += 8;
  else if (loginCount >= 5) engagement += 5;
  else if (loginCount >= 1) engagement += 2;
  if (input.hasAccountingIntegration) engagement += 4;
  if (input.calendarConnections > 0) engagement += 3;
  engagement = Math.min(engagement, 15);

  // ----- Value (max 10) -----
  let value = 0;
  if (input.invoices > 0) value += 6;
  if (input.timeEntries > 20) value += 4;
  value = Math.min(value, 10);

  const rawScore = recency + activation + monetization + engagement + value;

  const penalties = {
    flagged: input.isFlagged ? 20 : 0,
    banned: input.banned ? 40 : 0,
    pastDue: sub?.pastDueSince ? 10 : 0,
  };
  const penalty = penalties.flagged + penalties.banned + penalties.pastDue;

  const score = Math.max(0, Math.min(100, rawScore - penalty));

  return {
    score,
    label: healthLabel(score),
    breakdown: {
      recency: { score: recency, max: 25, daysSinceLogin, lastLoginAt },
      activation: {
        score: activation,
        max: 25,
        emailVerified: input.emailVerified,
        onboardingCompleted: input.onboardingCompleted,
        clients: input.clients,
        projects: input.projects,
        timeEntries: input.timeEntries,
      },
      monetization: {
        score: monetization,
        max: 25,
        subscriptionStatus: sub?.status ?? null,
        trialEndsAt: sub?.trialEndsAt ?? null,
      },
      engagement: {
        score: engagement,
        max: 15,
        loginsLast30Days: loginCount,
        hasAccountingIntegration: input.hasAccountingIntegration,
        calendarConnections: input.calendarConnections,
      },
      value: {
        score: value,
        max: 10,
        invoices: input.invoices,
        timeEntries: input.timeEntries,
      },
    },
    penalties,
  };
}

type Db = Pick<typeof appDb, "select">;

/** Per-user row counts for `table.userId IN (ids)`, as a Map. */
async function countByUser(
  db: Db,
  // biome-ignore lint/suspicious/noExplicitAny: any table with a user_id column
  table: any,
  userIds: string[],
): Promise<Map<string, number>> {
  const rows = await db
    .select({ userId: table.userId, n: count() })
    .from(table)
    .where(inArray(table.userId, userIds))
    .groupBy(table.userId);
  return new Map(
    (rows as Array<{ userId: string; n: number }>).map((r) => [
      r.userId,
      Number(r.n),
    ]),
  );
}

/**
 * Reads the score inputs for `userIds`: 8 queries regardless of how many
 * users, each limited to those users through their user-id indexes. Users
 * that do not exist are missing from the result.
 */
export async function loadHealthScoreInputs(
  db: Db,
  userIds: string[],
  now: Date,
): Promise<Map<string, HealthScoreInputs>> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return new Map();

  const thirtyDaysAgo = new Date(now);
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const [
    userRows,
    sessionRows,
    subscriptionRows,
    clientCounts,
    projectCounts,
    timeEntryCounts,
    invoiceCounts,
    calendarCounts,
  ] = await Promise.all([
    db
      .select({
        id: users.id,
        onboardingCompleted: users.onboardingCompleted,
        emailVerified: users.emailVerified,
        isFlagged: users.isFlagged,
        banned: users.banned,
        // Only whether a key is set; the keys never leave the database.
        hasAccounting: sql<boolean>`(${users.billyApiKey} IS NOT NULL AND ${users.billyApiKey} <> '') OR (${users.dineroApiKey} IS NOT NULL AND ${users.dineroApiKey} <> '') OR (${users.economicAppSecretToken} IS NOT NULL AND ${users.economicAppSecretToken} <> '')`,
      })
      .from(users)
      .where(inArray(users.id, ids)),
    db
      .select({
        userId: sessions.userId,
        lastLoginAt: max(sessions.createdAt),
        loginsLast30Days: count(
          sql`CASE WHEN ${gte(sessions.createdAt, thirtyDaysAgo)} THEN 1 END`,
        ),
      })
      .from(sessions)
      .where(inArray(sessions.userId, ids))
      .groupBy(sessions.userId),
    db
      .select({
        userId: subscriptions.userId,
        status: subscriptions.status,
        trialEndsAt: subscriptions.trialEndsAt,
        pastDueSince: subscriptions.pastDueSince,
      })
      .from(subscriptions)
      .where(inArray(subscriptions.userId, ids)),
    countByUser(db, clients, ids),
    countByUser(db, projects, ids),
    countByUser(db, timeEntries, ids),
    countByUser(db, invoices, ids),
    countByUser(db, calendarConnections, ids),
  ]);

  const sessionsByUser = new Map(sessionRows.map((r) => [r.userId, r]));
  // Same as the single-user findFirst: one subscription row per user.
  const subscriptionByUser = new Map<
    string,
    (typeof subscriptionRows)[number]
  >();
  for (const row of subscriptionRows) {
    if (row.userId && !subscriptionByUser.has(row.userId)) {
      subscriptionByUser.set(row.userId, row);
    }
  }

  const result = new Map<string, HealthScoreInputs>();
  for (const u of userRows) {
    const s = sessionsByUser.get(u.id);
    const sub = subscriptionByUser.get(u.id);
    result.set(u.id, {
      emailVerified: Boolean(u.emailVerified),
      onboardingCompleted: Boolean(u.onboardingCompleted),
      isFlagged: Boolean(u.isFlagged),
      banned: Boolean(u.banned),
      hasAccountingIntegration: Boolean(u.hasAccounting),
      lastLoginAt: s?.lastLoginAt ?? null,
      loginsLast30Days: Number(s?.loginsLast30Days ?? 0),
      subscription: sub
        ? {
            status: sub.status ?? null,
            trialEndsAt: sub.trialEndsAt ?? null,
            pastDueSince: sub.pastDueSince ?? null,
          }
        : null,
      clients: clientCounts.get(u.id) ?? 0,
      projects: projectCounts.get(u.id) ?? 0,
      timeEntries: timeEntryCounts.get(u.id) ?? 0,
      invoices: invoiceCounts.get(u.id) ?? 0,
      calendarConnections: calendarCounts.get(u.id) ?? 0,
    });
  }
  return result;
}
