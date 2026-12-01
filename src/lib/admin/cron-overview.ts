import { type SQL, sql } from "drizzle-orm";
import {
  EXPECTED_INTERVAL_MINUTES,
  isJobSilent,
} from "@/lib/cron/expected-schedule";
import {
  cronLogCutoff,
  getCronLogRetentionDays,
} from "@/lib/cron/log-retention";
import { parseDbTimestamp, toUtcSql } from "@/lib/time/db-timestamp";

/**
 * The admin cron overview (#1367) as one bounded query.
 *
 * One row per expected job name. Each job's latest run and its 24-hour
 * counts are two LATERAL lookups on `(job_name, started_at)`, so the cost is
 * a few index probes per job instead of a GROUP BY over all history. The
 * latest run is only looked up inside the retention window, which is also
 * the window `webhook-cleanup` keeps.
 */
export function cronOverviewQuery(
  jobNames: readonly string[],
  now: Date = new Date(),
  lookbackStart: Date = cronLogCutoff(now),
): SQL {
  const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const names = sql.join(
    jobNames.map((name) => sql`${name}`),
    sql`, `,
  );
  return sql`
    SELECT
      j.job_name,
      latest.started_at AS last_run_at,
      latest.status AS last_status,
      latest.error_message AS last_error_message,
      recent.runs AS runs_last_24h,
      recent.successes AS successes_last_24h,
      recent.errors AS errors_last_24h,
      recent.avg_duration AS avg_duration_ms
    FROM unnest(ARRAY[${names}]::text[]) AS j(job_name)
    LEFT JOIN LATERAL (
      SELECT l.started_at, l.status, l.error_message
      FROM cron_job_logs l
      WHERE l.job_name = j.job_name
        AND l.started_at >= ${toUtcSql(lookbackStart)}::timestamp
      ORDER BY l.started_at DESC
      LIMIT 1
    ) latest ON true
    LEFT JOIN LATERAL (
      SELECT
        COUNT(*) AS runs,
        COUNT(*) FILTER (WHERE l.status = 'success') AS successes,
        COUNT(*) FILTER (WHERE l.status = 'error') AS errors,
        AVG(l.duration_ms) AS avg_duration
      FROM cron_job_logs l
      WHERE l.job_name = j.job_name
        AND l.started_at >= ${toUtcSql(since24h)}::timestamp
    ) recent ON true
  `;
}

export type CronOverviewDbRow = {
  job_name: string;
  last_run_at: Date | string | null;
  last_status: string | null;
  last_error_message: string | null;
  runs_last_24h: number | string | null;
  successes_last_24h: number | string | null;
  errors_last_24h: number | string | null;
  avg_duration_ms: number | string | null;
};

export type CronOverviewRow = {
  jobName: string;
  expectedIntervalMinutes: number;
  lastRunAt: Date | null;
  lastStatus: string | null;
  lastErrorMessage: string | null;
  runsLast24h: number;
  successesLast24h: number;
  errorsLast24h: number;
  /**
   * Successful share of the last 24 hours' runs in percent. Partial runs
   * count in the denominator. Null when nothing ran.
   */
  successRate: number | null;
  avgDurationMs: number | null;
  isSilent: boolean;
  /**
   * False when the lookback window holds no run. Older rows are pruned, so
   * the overview cannot tell "never ran" from "stopped running".
   */
  hasRunInWindow: boolean;
  /** Length of the lookback window, for "no run in N days". */
  windowDays: number;
};

/** Maps the query rows to the overview shape, in `jobNames` order. */
export function toCronOverview(
  jobNames: readonly string[],
  rows: readonly CronOverviewDbRow[],
  windowDays: number = getCronLogRetentionDays(),
): CronOverviewRow[] {
  const byJob = new Map(rows.map((r) => [r.job_name, r]));
  return jobNames.map((jobName) => {
    const row = byJob.get(jobName);
    const lastRunAt = parseDbTimestamp(row?.last_run_at ?? null);
    const avg = row?.avg_duration_ms;
    const runsLast24h = Number(row?.runs_last_24h ?? 0);
    const successesLast24h = Number(row?.successes_last_24h ?? 0);
    return {
      jobName,
      expectedIntervalMinutes: EXPECTED_INTERVAL_MINUTES[jobName] ?? 0,
      lastRunAt,
      lastStatus: row?.last_status ?? null,
      lastErrorMessage: row?.last_error_message ?? null,
      runsLast24h,
      successesLast24h,
      errorsLast24h: Number(row?.errors_last_24h ?? 0),
      successRate:
        runsLast24h === 0
          ? null
          : Math.round((successesLast24h / runsLast24h) * 100),
      avgDurationMs:
        avg !== null && avg !== undefined ? Math.round(Number(avg)) : null,
      isSilent: isJobSilent(jobName, lastRunAt),
      hasRunInWindow: lastRunAt !== null,
      windowDays,
    };
  });
}
