import { EXPECTED_INTERVAL_MINUTES } from "./expected-schedule";

/**
 * How long `cron_job_logs` rows are kept (#1367). `webhook-cleanup` deletes
 * older rows daily, and the admin cron overview only looks this far back.
 *
 * Configurable with `CRON_LOG_RETENTION_DAYS`. The value can never go below
 * twice the longest expected interval (a monthly job), so silence detection
 * (`isJobSilent`: no run within 2× the interval) still sees the last run.
 */
export const DEFAULT_CRON_LOG_RETENTION_DAYS = 90;

const MINUTES_PER_DAY = 24 * 60;

export const MIN_CRON_LOG_RETENTION_DAYS = Math.ceil(
  (2 * Math.max(...Object.values(EXPECTED_INTERVAL_MINUTES))) / MINUTES_PER_DAY,
);

export function getCronLogRetentionDays(
  raw: string | undefined = process.env.CRON_LOG_RETENTION_DAYS,
): number {
  const parsed = raw?.trim() ? Number(raw) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_CRON_LOG_RETENTION_DAYS;
  }
  return Math.max(Math.floor(parsed), MIN_CRON_LOG_RETENTION_DAYS);
}

/** Oldest `started_at` that is kept and shown, relative to `now`. */
export function cronLogCutoff(
  now: Date = new Date(),
  days: number = getCronLogRetentionDays(),
): Date {
  return new Date(now.getTime() - days * MINUTES_PER_DAY * 60_000);
}
