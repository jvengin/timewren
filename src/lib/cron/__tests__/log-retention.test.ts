import { describe, expect, it } from "vitest";
import { EXPECTED_INTERVAL_MINUTES } from "../expected-schedule";
import {
  cronLogCutoff,
  DEFAULT_CRON_LOG_RETENTION_DAYS,
  getCronLogRetentionDays,
  MIN_CRON_LOG_RETENTION_DAYS,
} from "../log-retention";

describe("getCronLogRetentionDays", () => {
  it("defaults to 90 days when unset, empty or invalid", () => {
    expect(getCronLogRetentionDays(undefined)).toBe(
      DEFAULT_CRON_LOG_RETENTION_DAYS,
    );
    expect(getCronLogRetentionDays("")).toBe(DEFAULT_CRON_LOG_RETENTION_DAYS);
    expect(getCronLogRetentionDays("abc")).toBe(
      DEFAULT_CRON_LOG_RETENTION_DAYS,
    );
    expect(getCronLogRetentionDays("0")).toBe(DEFAULT_CRON_LOG_RETENTION_DAYS);
    expect(getCronLogRetentionDays("-5")).toBe(DEFAULT_CRON_LOG_RETENTION_DAYS);
  });

  it("uses a configured value above the minimum", () => {
    expect(getCronLogRetentionDays("180")).toBe(180);
    expect(getCronLogRetentionDays("120.7")).toBe(120);
  });

  it("never goes below twice the longest expected interval", () => {
    expect(getCronLogRetentionDays("7")).toBe(MIN_CRON_LOG_RETENTION_DAYS);
    const longestMinutes = Math.max(
      ...Object.values(EXPECTED_INTERVAL_MINUTES),
    );
    expect(MIN_CRON_LOG_RETENTION_DAYS * 24 * 60).toBeGreaterThanOrEqual(
      2 * longestMinutes,
    );
  });

  it("keeps the last run of a healthy monthly job inside the window", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    const cutoff = cronLogCutoff(now, MIN_CRON_LOG_RETENTION_DAYS);
    // vacation-accrual is the longest job; a run just before 2× its interval
    // is not silent, so it must not be pruned or hidden.
    const longest = Object.entries(EXPECTED_INTERVAL_MINUTES).sort(
      (a, b) => b[1] - a[1],
    )[0];
    const lastRun = new Date(now.getTime() - (2 * longest[1] - 1) * 60_000);
    expect(lastRun.getTime()).toBeGreaterThan(cutoff.getTime());
  });
});

describe("cronLogCutoff", () => {
  it("subtracts whole days", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    expect(cronLogCutoff(now, 90).toISOString()).toBe(
      "2026-08-31T12:00:00.000Z",
    );
  });
});
