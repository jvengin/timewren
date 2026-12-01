import { describe, expect, it, vi } from "vitest";
import { router } from "../../trpc";
import { adminMonitoringRouter } from "./monitoring";
import { adminWebhooksRouter } from "./webhooks";

vi.mock("@/lib/auth/active-org", () => ({
  resolveActiveOrgId: async () => null,
}));

type Context = Parameters<typeof adminMonitoringRouter.createCaller>[0];

const adminRouter = router({
  admin: router({
    ...adminMonitoringRouter._def.record,
    webhooks: adminWebhooksRouter,
  }),
});

function makeCaller(role: string, db: object) {
  return adminRouter.createCaller({
    session: { user: { id: "staff" } } as never,
    db: db as never,
    headers: null,
    memo: new Map<string, Promise<string | null>>([
      ["org:staff", Promise.resolve(null)],
      ["userRole:staff", Promise.resolve(role)],
    ]),
  }).admin;
}

describe("shared admin monitoring", () => {
  it.each(["supporter", "user"])(
    "rejects detailed queries from %s before reading data",
    async (role) => {
      const select = vi.fn();
      const execute = vi.fn();
      const caller = makeCaller(role, { select, execute });
      const requests = [
        caller.getStatusNow(),
        caller.getCronJobsOverview(),
        caller.getCronJobLogs({}),
        caller.webhooks.listEmailDeliveries({}),
      ];
      await Promise.all(
        requests.map(async (request) => {
          await expect(request).rejects.toMatchObject({ code: "FORBIDDEN" });
        }),
      );
      expect(select).not.toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("reads only the bounded run list for the polled run panel", async () => {
    const chain = {
      from: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: vi.fn(() => chain),
      offset: vi.fn(async () => [{ id: "run-1" }]),
    };
    const { limit } = chain;
    const select = vi.fn(() => chain);
    const selectDistinct = vi.fn();
    const insert = vi.fn();

    const result = await makeCaller("admin", {
      select,
      selectDistinct,
      insert,
    }).getCronJobLogs({ jobName: "import", limit: 25, runsOnly: true });

    expect(result.logs).toEqual([{ id: "run-1" }]);
    expect(result.total).toBeNull();
    expect(select).toHaveBeenCalledTimes(1);
    expect(limit).toHaveBeenCalledWith(25);
    expect(selectDistinct).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });

  it("counts partial runs in the denominator and distinguishes missing runs from zero duration", async () => {
    // One bounded query (#1367): the router maps its raw rows.
    const execute = vi.fn(async () => [
      {
        job_name: "import",
        last_run_at: new Date(),
        last_status: "partial",
        last_error_message: null,
        runs_last_24h: 4,
        successes_last_24h: "2",
        errors_last_24h: "1",
        avg_duration_ms: "0",
      },
    ]);

    const overview = await makeCaller("admin", {
      execute,
    }).getCronJobsOverview();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(overview.find((row) => row.jobName === "import")).toMatchObject({
      runsLast24h: 4,
      successesLast24h: 2,
      errorsLast24h: 1,
      successRate: 50,
      avgDurationMs: 0,
      lastStatus: "partial",
      isSilent: false,
    });
    expect(
      overview.find((row) => row.jobName === "timer-cleanup"),
    ).toMatchObject({
      runsLast24h: 0,
      successRate: null,
      avgDurationMs: null,
      isSilent: true,
    });
  });
});

describe("admin.getStatusNow", () => {
  it("denies a supporter before querying monitoring data", async () => {
    const findFirst = vi.fn().mockResolvedValue({ role: "supporter" });
    const caller = router({ admin: adminMonitoringRouter }).createCaller({
      db: { query: { users: { findFirst } } },
      session: { user: { id: "staff", role: "admin" } },
      headers: new Headers(),
    } as unknown as Context);

    await expect(caller.admin.getStatusNow()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(findFirst).toHaveBeenCalledOnce();
  });
});
