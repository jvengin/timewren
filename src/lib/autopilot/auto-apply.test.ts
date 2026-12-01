import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DaySuggestion } from "./score";

const suggestDayMock = vi.fn();
vi.mock("./suggest-day", () => ({
  suggestDay: (...args: unknown[]) => suggestDayMock(...args),
}));

import {
  autoApplyDay,
  type CreateEntry,
  EVENING_BUSY_RETRY_DELAY_MS,
  eveningRuns,
  isAutoApplyDate,
  MAX_CONCURRENT_RUNS,
  runWithBusyRetry,
} from "./auto-apply";
import { BUSY_RETRY_DELAYS_MS, busyRetryDelay } from "./busy-retry";
import { clientEntryIdFor } from "./entry-id";

const t = (hhmm: string) => new Date(`2026-11-27T${hhmm}:00Z`);

function suggestion(over: Partial<DaySuggestion>): DaySuggestion {
  return {
    key: "calendar:a",
    source: "calendar",
    start: t("09:00"),
    end: t("10:00"),
    hours: 1,
    description: "Møde",
    projectId: "p-1",
    clientId: "c-1",
    confidence: 95,
    reason: { code: "linkedProject", params: { name: "P" } },
    ...over,
  };
}

function fakeDb(threshold: number | null, locked = true) {
  const decisions: unknown[] = [];
  const linked: unknown[] = [];
  const lockQueries: unknown[] = [];
  const outcomes: ("commit" | "rollback")[] = [];
  const savepoints: ("release" | "rollback")[] = [];
  const conns = { open: 0, peak: 0 };
  // Skrivninger i en savepoint gemmes først, når den slippes uden fejl
  function writer(target: { decisions: unknown[]; linked: unknown[] }) {
    return {
      insert: vi.fn(() => ({
        values: (v: unknown) => {
          target.decisions.push(v);
          return { onConflictDoUpdate: async () => undefined };
        },
      })),
      update: vi.fn(() => ({
        set: (v: unknown) => ({
          where: async () => {
            target.linked.push(v);
          },
        }),
      })),
    };
  }
  // Som drizzle: `transaction` på en transaktion er en savepoint. time.create
  // kalder selv `transaction` på den db, den får, så den skal findes dér.
  function savepointOf(): (
    fn: (sp: never) => Promise<unknown>,
  ) => Promise<unknown> {
    return async (fn) => {
      const staged = { decisions: [] as unknown[], linked: [] as unknown[] };
      const sp = { ...writer(staged), transaction: savepointOf() };
      try {
        const out = await fn(sp as never);
        decisions.push(...staged.decisions);
        linked.push(...staged.linked);
        savepoints.push("release");
        return out;
      } catch (error) {
        savepoints.push("rollback");
        throw error;
      }
    };
  }
  const tx = {
    execute: vi.fn(async (q: unknown) => {
      lockQueries.push(q);
      return [{ locked }];
    }),
    ...writer({ decisions, linked }),
    transaction: savepointOf(),
  };
  // Den fælles pool kan kun læse tærsklen og åbne kørslens transaktion:
  // alt andet skal ske i transaktionen (tx), ellers kaster testen
  const pool = {
    query: {
      users: {
        findFirst: vi.fn(async () => ({
          timesheetAutopilotThreshold: threshold,
        })),
      },
    },
    transaction: vi.fn(async (fn: (t: never) => Promise<unknown>) => {
      conns.open++;
      conns.peak = Math.max(conns.peak, conns.open);
      try {
        const out = await fn(tx as never);
        outcomes.push("commit");
        return out;
      } catch (error) {
        outcomes.push("rollback");
        throw error;
      } finally {
        conns.open--;
      }
    }),
  };
  return {
    db: pool as never,
    tx,
    decisions,
    linked,
    lockQueries,
    outcomes,
    savepoints,
    conns,
  };
}

describe("autoApplyDay", () => {
  beforeEach(() => {
    suggestDayMock.mockReset();
    // Testenes dato (27/11) er "i dag"; kun Date forfalskes, ikke timere
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(t("20:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("fører intet uden klik for dage før i går, heller ikke med tærskel", async () => {
    const { db } = fakeDb(80);
    suggestDayMock.mockResolvedValue({ suggestions: [suggestion({})] });
    const create = vi.fn();
    const old = await autoApplyDay(
      db,
      { userId: "u", orgId: "o", date: "2026-08-27" },
      create,
    );
    expect(old).toMatchObject({ applied: 0, outOfRange: true });
    // Forgårs dato er også uden for
    const dayBefore = await autoApplyDay(
      db,
      { userId: "u", orgId: "o", date: "2026-11-25" },
      create,
    );
    expect(dayBefore).toMatchObject({ applied: 0, outOfRange: true });
    expect(suggestDayMock).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("i går og i dag (dansk dato) må autoføres", () => {
    const now = t("20:00");
    expect(isAutoApplyDate("2026-11-27", now)).toBe(true);
    expect(isAutoApplyDate("2026-11-26", now)).toBe(true);
    expect(isAutoApplyDate("2026-11-25", now)).toBe(false);
    expect(isAutoApplyDate("2026-11-28", now)).toBe(false);
    // 23:30 UTC er allerede 28/11 i København
    expect(isAutoApplyDate("2026-11-28", t("23:30"))).toBe(true);
    expect(isAutoApplyDate("2026-11-26", t("23:30"))).toBe(false);
  });

  it("uden tærskel: intet hentes og intet føres", async () => {
    const { db } = fakeDb(null);
    const create = vi.fn();
    const r = await autoApplyDay(
      db,
      { userId: "u", orgId: "o", date: "2026-11-27" },
      create,
    );
    expect(r).toMatchObject({ threshold: null, applied: 0 });
    expect(suggestDayMock).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("fører kun de sikre, ikke-overlappende forslag via time.create", async () => {
    const { db, tx, decisions, linked, lockQueries, outcomes, savepoints } =
      fakeDb(80);
    suggestDayMock.mockResolvedValue({
      suggestions: [
        suggestion({ key: "calendar:a" }),
        // Kopi af samme tidsrum med lavere sikkerhed: må ikke føres
        suggestion({ key: "calendar:b", confidence: 85 }),
        suggestion({
          key: "calendar:c",
          start: t("11:00"),
          end: t("12:00"),
          confidence: 60,
        }),
        suggestion({
          key: "calendar:d",
          start: t("13:00"),
          end: t("14:00"),
          needsReview: true,
          confidence: 45,
        }),
      ],
    });
    // Som time.create: åbner sin egen transaktion på den db, den får
    const create = vi.fn<CreateEntry>(async (_input, db) =>
      db.transaction(async () => ({
        id: "entry-1",
        complianceWarnings: ["Over 10 timer"],
      })),
    );
    const r = await autoApplyDay(
      db,
      { userId: "u", orgId: "o", date: "2026-11-27" },
      create,
    );
    expect(r).toMatchObject({
      applied: 1,
      failed: 0,
      warnings: ["Over 10 timer"],
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      {
        description: "Møde",
        hours: 1,
        date: "2026-11-27",
        startTime: t("09:00").toISOString(),
        endTime: t("10:00").toISOString(),
        projectId: "p-1",
        clientId: "c-1",
        clientEntryId: await clientEntryIdFor("u", "calendar:a"),
        source: "autopilot",
      },
      expect.objectContaining({ transaction: expect.any(Function) }),
    );
    // Posten skrives i en savepoint i kørslens transaktion, ikke på poolen
    expect(create.mock.calls[0][1]).not.toBe(db);
    expect(create.mock.calls[0][1]).not.toBe(tx);
    // Forslag og lås går gennem samme transaktion; låsen er en
    // transaktionslås, så der er ingen oplåsning
    expect(suggestDayMock.mock.calls[0][0]).toBe(tx);
    expect(lockQueries).toHaveLength(1);
    expect(outcomes).toEqual(["commit"]);
    // Én savepoint for forslaget og én for time.create's egen transaktion
    expect(savepoints).toEqual(["release", "release"]);
    expect(decisions).toEqual([
      expect.objectContaining({
        userId: "u",
        organizationId: "o",
        sourceKey: "calendar:a",
        decision: "auto_applied",
        timeEntryId: "entry-1",
      }),
    ]);
    expect(linked).toHaveLength(1);
  });

  it("en fejl (fx låst dag) rulles tilbage alene og stopper ikke resten", async () => {
    const { db, decisions, outcomes, savepoints } = fakeDb(80);
    suggestDayMock.mockResolvedValue({
      suggestions: [
        suggestion({ key: "calendar:a" }),
        suggestion({ key: "calendar:b", start: t("11:00"), end: t("12:00") }),
      ],
    });
    const create = vi
      .fn()
      .mockRejectedValueOnce(new Error("locked"))
      .mockResolvedValueOnce({ id: "e2" });
    const r = await autoApplyDay(
      db,
      { userId: "u", orgId: "o", date: "2026-11-27" },
      create,
    );
    expect(r).toMatchObject({ applied: 1, failed: 1 });
    expect(savepoints).toEqual(["rollback", "release"]);
    expect(outcomes).toEqual(["commit"]);
    expect(decisions).toEqual([
      expect.objectContaining({ sourceKey: "calendar:b", timeEntryId: "e2" }),
    ]);
  });

  it("en fejlet beslutning rulles tilbage sammen med sin post", async () => {
    const { db, tx, decisions, savepoints } = fakeDb(80);
    suggestDayMock.mockResolvedValue({
      suggestions: [suggestion({ key: "calendar:a" })],
    });
    const create = vi.fn(async (_i: unknown, sp: { insert: unknown }) => {
      // Beslutningen skrives på samme savepoint og fejler
      (sp.insert as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
        throw new Error("constraint");
      });
      return { id: "e1" };
    });
    const r = await autoApplyDay(
      db,
      { userId: "u", orgId: "o", date: "2026-11-27" },
      create,
    );
    expect(r).toMatchObject({ applied: 0, failed: 1 });
    expect(savepoints).toEqual(["rollback"]);
    expect(decisions).toEqual([]);
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it("en samtidig kørsel for samme bruger fører intet", async () => {
    const { db, lockQueries } = fakeDb(80, false);
    suggestDayMock.mockResolvedValue({
      suggestions: [suggestion({ key: "calendar:a" })],
    });
    const create = vi.fn();
    const r = await autoApplyDay(
      db,
      { userId: "u", orgId: "o", date: "2026-11-27" },
      create,
    );
    expect(lockQueries).toHaveLength(1);
    expect(r).toMatchObject({ applied: 0, busy: true });
    expect(suggestDayMock).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("låsen slippes (rollback), også når forslagene fejler", async () => {
    const { db, lockQueries, outcomes } = fakeDb(80);
    suggestDayMock.mockRejectedValue(new Error("boom"));
    await expect(
      autoApplyDay(
        db,
        { userId: "u", orgId: "o", date: "2026-11-27" },
        vi.fn(),
      ),
    ).rejects.toThrow("boom");
    expect(lockQueries).toHaveLength(1);
    expect(String(JSON.stringify(lockQueries[0]))).toContain(
      "pg_try_advisory_xact_lock",
    );
    expect(outcomes).toEqual(["rollback"]);
  });

  it("højst MAX_CONCURRENT_RUNS kørsler holder en forbindelse ad gangen", async () => {
    const { db, conns } = fakeDb(80);
    const gates: (() => void)[] = [];
    suggestDayMock.mockImplementation(
      () =>
        new Promise((resolve) =>
          gates.push(() => resolve({ suggestions: [] })),
        ),
    );
    const runs = Array.from({ length: MAX_CONCURRENT_RUNS + 3 }, (_, i) =>
      autoApplyDay(
        db,
        { userId: `u${i}`, orgId: "o", date: "2026-11-27" },
        vi.fn(),
      ),
    );
    // Slip kørslerne én for én, til alle er færdige
    for (let done = 0; done < runs.length; ) {
      await new Promise((r) => setTimeout(r, 0));
      const gate = gates.shift();
      if (gate) {
        gate();
        done++;
      }
    }
    await Promise.all(runs);
    expect(conns.peak).toBe(MAX_CONCURRENT_RUNS);
  });

  it("aftenkørslen prøver en optaget kørsel igen efter de andre", async () => {
    const order: string[] = [];
    const answers: Record<string, boolean[]> = {
      a: [true, false],
      b: [false],
      c: [true, true],
    };
    const apply = vi.fn(async (run: string) => {
      order.push(run);
      const busy = answers[run].shift() ?? false;
      return {
        threshold: 80,
        applied: busy ? 0 : 1,
        failed: 0,
        warnings: [],
        busy,
      };
    });
    const sleeps: number[] = [];
    const out = await runWithBusyRetry(
      ["a", "b", "c", "d"],
      async (r) => {
        if (r === "d") throw new Error("x");
        return apply(r);
      },
      {
        sleep: async (ms) => {
          sleeps.push(ms);
          order.push("pause");
        },
      },
    );
    // Pausen før genforsøget giver den kørsel, der holdt låsen, tid til at
    // blive færdig; den første runde venter ikke
    expect(order).toEqual(["a", "b", "c", "pause", "a", "c"]);
    expect(sleeps).toEqual([EVENING_BUSY_RETRY_DELAY_MS]);
    expect(EVENING_BUSY_RETRY_DELAY_MS).toBeGreaterThanOrEqual(10_000);
    expect(out.results).toHaveLength(2);
    expect(out.stillBusy).toEqual(["c"]);
    expect(out.errors).toBe(1);
  });

  it("skuffen prøver igen et begrænset antal gange", () => {
    expect(busyRetryDelay(1)).toBeGreaterThan(0);
    expect(busyRetryDelay(BUSY_RETRY_DELAYS_MS.length)).not.toBeNull();
    expect(busyRetryDelay(BUSY_RETRY_DELAYS_MS.length + 1)).toBeNull();
  });

  it("aftenkørslen dækker alle organisationer, i går og i dag", () => {
    expect(eveningRuns(["o1", "o2", "o1"], "2026-11-28", "2026-11-27")).toEqual(
      [
        { orgId: "o1", date: "2026-11-27" },
        { orgId: "o2", date: "2026-11-27" },
        { orgId: "o1", date: "2026-11-28" },
        { orgId: "o2", date: "2026-11-28" },
      ],
    );
    expect(eveningRuns([], "2026-11-28", "2026-11-27")).toEqual([]);
  });

  it("idempotensnøglen er stabil pr. forslag og bruger", async () => {
    const a = await clientEntryIdFor("u1", "calendar:a");
    expect(a).toBe(await clientEntryIdFor("u1", "calendar:a"));
    expect(a).not.toBe(await clientEntryIdFor("u1", "calendar:b"));
    // Samme aktivitetsnøgle hos to brugere (fx github.com over midnat) må
    // aldrig give samme globalt unikke clientEntryId
    const key = "browser:github.com:2026-11-26T23:00:00.000Z";
    expect(await clientEntryIdFor("u1", key)).not.toBe(
      await clientEntryIdFor("u2", key),
    );
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});
