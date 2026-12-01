import { type SQL, sql } from "drizzle-orm";
import { sessionOrganizationIdSql } from "@/lib/auth/active-org";
import { sessions, users } from "@/lib/db/schema";
import {
  addMonthsToDateStr,
  copenhagenDayStart,
  monthStartDateStr,
} from "@/lib/time/copenhagen";
import { toUtcSql } from "@/lib/time/db-timestamp";

/** Retention is followed for at most this many months after sign-up. */
export const MAX_RETENTION_MONTHS = 5;

export type CohortMonth = { label: string; start: Date; end: Date };

/**
 * The last `months` Danish calendar months, oldest first, with exclusive
 * end bounds (#734). `today` is a Copenhagen date string (YYYY-MM-DD).
 */
export function cohortMonths(today: string, months: number): CohortMonth[] {
  const thisMonth = monthStartDateStr(today);
  return Array.from({ length: months }, (_, k) => {
    const monthStr = addMonthsToDateStr(thisMonth, k - (months - 1));
    return {
      label: monthStr.slice(0, 7),
      start: copenhagenDayStart(monthStr),
      end: copenhagenDayStart(addMonthsToDateStr(monthStr, 1)),
    };
  });
}

/**
 * Sign-ups per month and, per later month, how many of them had a session
 * (#1372). One query for every cohort: rows with `active_idx` NULL are the
 * cohort sizes, the others the distinct active users of cohort `cohort_idx`
 * in month `active_idx`. Demo accounts are excluded, test accounts through
 * `realUsers` / `realOrganization` like the other analytics procedures.
 */
export function retentionCohortsQuery(opts: {
  months: CohortMonth[];
  realUsers: SQL | undefined;
  realOrganization: (id: SQL) => SQL | undefined;
}): SQL {
  const monthRows = sql.join(
    opts.months.map(
      (m, idx) =>
        sql`(${idx}::int, ${toUtcSql(m.start)}::timestamp, ${toUtcSql(m.end)}::timestamp)`,
    ),
    sql`, `,
  );
  const realUsers = opts.realUsers ?? sql`true`;
  const realOrganization =
    opts.realOrganization(sessionOrganizationIdSql()) ?? sql`true`;
  return sql`
    WITH months(idx, start_at, end_at) AS (VALUES ${monthRows}),
    cohort_users AS (
      SELECT m.idx AS cohort_idx, ${users.id} AS user_id
      FROM ${users}
      JOIN months m
        ON ${users.createdAt} >= m.start_at AND ${users.createdAt} < m.end_at
      WHERE ${users.isDemo} IS NOT TRUE AND ${realUsers}
    ),
    active AS (
      SELECT DISTINCT cu.cohort_idx, m.idx AS active_idx, cu.user_id
      FROM cohort_users cu
      JOIN ${sessions} ON ${sessions.userId} = cu.user_id
      JOIN months m
        ON ${sessions.createdAt} >= m.start_at AND ${sessions.createdAt} < m.end_at
      WHERE m.idx > cu.cohort_idx
        AND m.idx <= cu.cohort_idx + ${MAX_RETENTION_MONTHS}
        AND ${realOrganization}
    )
    SELECT cohort_idx, NULL::int AS active_idx, COUNT(*)::int AS n
    FROM cohort_users GROUP BY cohort_idx
    UNION ALL
    SELECT cohort_idx, active_idx, COUNT(*)::int AS n
    FROM active GROUP BY cohort_idx, active_idx
  `;
}

export type RetentionCohortRow = {
  cohort_idx: number;
  active_idx: number | null;
  n: number | string;
};

/**
 * Builds the response: per cohort (oldest first) the sign-up count and the
 * active users in each following month up to the current month, at most
 * {@link MAX_RETENTION_MONTHS}. Empty cohorts have no retention.
 */
export function assembleRetentionCohorts(
  months: CohortMonth[],
  rows: readonly RetentionCohortRow[],
) {
  const size = new Map<number, number>();
  const active = new Map<string, number>();
  for (const r of rows) {
    if (r.active_idx === null) size.set(Number(r.cohort_idx), Number(r.n));
    else active.set(`${r.cohort_idx}:${r.active_idx}`, Number(r.n));
  }
  return months.map((m, idx) => {
    const signupCount = size.get(idx) ?? 0;
    const followMonths = Math.min(
      months.length - 1 - idx,
      MAX_RETENTION_MONTHS,
    );
    const retention =
      signupCount === 0
        ? []
        : Array.from(
            { length: followMonths },
            (_, k) => active.get(`${idx}:${idx + k + 1}`) ?? 0,
          );
    return { cohortMonth: m.label, signupCount, retention };
  });
}
