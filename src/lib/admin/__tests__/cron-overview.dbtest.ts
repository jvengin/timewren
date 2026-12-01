/**
 * The admin cron overview query (#1367) against real Postgres: right numbers
 * per job, nothing older than the window, and the plan uses the
 * (job_name, started_at) index. Runs only with TT_DB_TESTS=1 and a
 * DATABASE_URL to a throwaway database with the repo schema
 * (see docs/testing/timer-model-tests.md).
 *
 * Set CRON_OVERVIEW_EXPLAIN=1 to print the plan.
 */
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/lib/db/schema";
import { toUtcSql } from "@/lib/time/db-timestamp";
import {
  type CronOverviewDbRow,
  cronOverviewQuery,
  toCronOverview,
} from "../cron-overview";

const ENABLED = process.env.TT_DB_TESTS === "1";
const NOW = new Date("2026-11-29T12:00:00Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

describe.skipIf(!ENABLED)("cron overview query", () => {
  let client: postgres.Sql;
  // biome-ignore lint/suspicious/noExplicitAny: test-db uden app-typen
  let db: any;
  const tag = `cro${Date.now().toString(36)}`;
  const busy = `${tag}-busy`;
  const daily = `${tag}-daily`;
  const old = `${tag}-old`;
  const never = `${tag}-never`;
  const names = [busy, daily, old, never];

  async function run(
    job: string,
    startedAt: Date,
    status = "success",
    durationMs = 100,
    errorMessage: string | null = null,
  ) {
    await client`INSERT INTO cron_job_logs (job_name, status, started_at, duration_ms, error_message)
      VALUES (${job}, ${status}, ${toUtcSql(startedAt)}::timestamp, ${durationMs}, ${errorMessage})`;
  }

  beforeAll(async () => {
    client = postgres(process.env.DATABASE_URL as string, { max: 1 });
    db = drizzle(client, { schema });
    // busy: every 5 min for 2 days, two errors within the last 24 h
    await client`INSERT INTO cron_job_logs (job_name, status, started_at, duration_ms)
      SELECT ${busy}, 'success',
        ${toUtcSql(NOW)}::timestamp - make_interval(mins => g * 5), 200
      FROM generate_series(1, 2 * 288) AS g`;
    await run(busy, minutesAgo(2), "error", 400, "boom");
    await run(busy, minutesAgo(60 * 20), "error", 400, "older boom");
    // daily: ran 30 h ago (outside 24 h, inside the window)
    await run(daily, minutesAgo(30 * 60), "success", 50);
    // old: only a run 100 days ago, outside a 90 day window
    await run(old, minutesAgo(100 * 24 * 60), "error", 10, "ancient");
    // Bulk history for other jobs, so the planner sees a realistic table:
    // 40 jobs, each running every 15 minutes, over 90 days.
    await client`INSERT INTO cron_job_logs (job_name, status, started_at, duration_ms)
      SELECT ${tag} || '-bulk-' || j, 'success',
        ${toUtcSql(NOW)}::timestamp - make_interval(mins => g * 15), 10
      FROM generate_series(1, 40) AS j, generate_series(1, 90 * 96) AS g`;
    await client`ANALYZE cron_job_logs`;
  });

  afterAll(async () => {
    await client`DELETE FROM cron_job_logs WHERE job_name LIKE ${`${tag}%`}`;
    await client.end();
  });

  async function overview() {
    const lookback = new Date(NOW.getTime() - 90 * 24 * 60 * 60_000);
    const rows = await db.execute(cronOverviewQuery(names, NOW, lookback));
    return toCronOverview(names, rows as unknown as CronOverviewDbRow[], 90);
  }

  it("returns latest run and 24 h counts per job, bounded by the window", async () => {
    const [b, d, o, n] = await overview();

    expect(b.jobName).toBe(busy);
    // 288 scheduled runs in (now-24h, now) — g = 1..288 — plus both errors
    expect(b.runsLast24h).toBe(288 + 2);
    expect(b.errorsLast24h).toBe(2);
    expect(b.successesLast24h).toBe(288);
    expect(b.successRate).toBe(Math.round((288 / 290) * 100));
    expect(b.lastStatus).toBe("error");
    expect(b.lastErrorMessage).toBe("boom");
    expect(b.lastRunAt?.toISOString()).toBe(minutesAgo(2).toISOString());

    expect(d.runsLast24h).toBe(0);
    expect(d.avgDurationMs).toBeNull();
    expect(d.successRate).toBeNull();
    expect(d.lastRunAt?.toISOString()).toBe(minutesAgo(30 * 60).toISOString());
    expect(d.hasRunInWindow).toBe(true);

    // A run older than the window is neither shown nor counted.
    expect(o.lastRunAt).toBeNull();
    expect(o.lastStatus).toBeNull();
    expect(o.hasRunInWindow).toBe(false);
    expect(o.windowDays).toBe(90);

    expect(n.lastRunAt).toBeNull();
    expect(n.runsLast24h).toBe(0);
  });

  it("uses the (job_name, started_at) index and no sequential scan", async () => {
    const lookback = new Date(NOW.getTime() - 90 * 24 * 60 * 60_000);
    const query = cronOverviewQuery(names, NOW, lookback);
    // biome-ignore lint/suspicious/noExplicitAny: drizzle's SQL builder
    const { sql: text, params } = (db as any).dialect.sqlToQuery(query);
    const plan = await client.unsafe(
      `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) ${text}`,
      params,
    );
    const lines = plan.map((r) => r["QUERY PLAN"] as string);
    if (process.env.CRON_OVERVIEW_EXPLAIN === "1") {
      console.log(lines.join("\n"));
    }
    const joined = lines.join("\n");
    expect(joined).toContain("cron_job_logs_job_name_started_at_idx");
    expect(joined).not.toMatch(/Seq Scan on cron_job_logs/);
  });
});
