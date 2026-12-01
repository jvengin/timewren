import { describe, expect, it } from "vitest";
import { toCronOverview } from "../cron-overview";

describe("toCronOverview", () => {
  it("keeps the expected-job order and fills jobs without rows", () => {
    const rows = toCronOverview(
      ["import", "daily-digest"],
      [
        {
          job_name: "daily-digest",
          last_run_at: "2026-11-29 06:00:00.000",
          last_status: "success",
          last_error_message: null,
          runs_last_24h: "4",
          successes_last_24h: "2",
          errors_last_24h: "1",
          avg_duration_ms: "1234.6",
        },
      ],
      62,
    );
    expect(rows.map((r) => r.jobName)).toEqual(["import", "daily-digest"]);
    expect(rows[0]).toMatchObject({
      lastRunAt: null,
      runsLast24h: 0,
      errorsLast24h: 0,
      successRate: null,
      avgDurationMs: null,
      isSilent: true,
      hasRunInWindow: false,
      windowDays: 62,
      expectedIntervalMinutes: 2,
    });
    // Raw SQL timestamps are zoneless UTC.
    expect(rows[1].lastRunAt?.toISOString()).toBe("2026-11-29T06:00:00.000Z");
    expect(rows[1]).toMatchObject({
      lastStatus: "success",
      runsLast24h: 4,
      successesLast24h: 2,
      errorsLast24h: 1,
      // The fourth run was partial: it counts in the denominator.
      successRate: 50,
      avgDurationMs: 1235,
      hasRunInWindow: true,
      expectedIntervalMinutes: 24 * 60,
    });
  });

  it("treats a NULL average (no runs in 24 h) as no duration", () => {
    const [row] = toCronOverview(
      ["daily-digest"],
      [
        {
          job_name: "daily-digest",
          last_run_at: new Date("2026-11-27T06:00:00Z"),
          last_status: "error",
          last_error_message: "x",
          runs_last_24h: 0,
          successes_last_24h: 0,
          errors_last_24h: 0,
          avg_duration_ms: null,
        },
      ],
    );
    expect(row.avgDurationMs).toBeNull();
    expect(row.successRate).toBeNull();
    expect(row.lastErrorMessage).toBe("x");
  });
});
