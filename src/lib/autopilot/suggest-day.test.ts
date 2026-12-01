import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

// suggest-day.ts trækker AI-klienten med, som åbner DB ved import
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/auth/active-org", () => ({ resolvePrimaryOrgId: vi.fn() }));

import { clipActivityToDay, suggestDay } from "./suggest-day";

const at = (iso: string) => new Date(iso);

describe("clipActivityToDay", () => {
  const dayStart = at("2026-11-26T23:00:00Z"); // 27/11 00:00 i København
  const until = at("2026-11-27T20:00:00Z");

  it("dropper blokke fra andre dage og fra fremtiden og klipper kanterne", () => {
    const out = clipActivityToDay(
      [
        // Før midnat: dagen før
        {
          source: "browser",
          label: "a",
          start: at("2026-11-26T21:00:00Z"),
          end: at("2026-11-26T22:00:00Z"),
        },
        // Hen over midnat: klippes til dagens start
        {
          source: "browser",
          label: "b",
          start: at("2026-11-26T22:30:00Z"),
          end: at("2026-11-26T23:45:00Z"),
        },
        // Inden for dagen
        {
          source: "desktop",
          label: "c",
          start: at("2026-11-27T09:00:00Z"),
          end: at("2026-11-27T10:00:00Z"),
        },
        // Næste dag / efter nu
        {
          source: "browser",
          label: "d",
          start: at("2026-11-27T23:30:00Z"),
          end: at("2026-11-28T00:30:00Z"),
        },
      ],
      dayStart,
      until,
    );
    expect(out.map((b) => b.label)).toEqual(["b", "c"]);
    expect(out[0].start).toEqual(dayStart);
    expect(out[0].end).toEqual(at("2026-11-26T23:45:00Z"));
  });
});

describe("suggestDay", () => {
  const date = "2026-11-27";
  const now = at("2026-11-27T20:00:00Z");
  const dialect = new PgDialect();
  const render = (where: unknown) =>
    dialect.sqlToQuery(where as Parameters<PgDialect["sqlToQuery"]>[0]);

  function fakeDb(opts: {
    decisions?: { sourceKey: string }[];
    existing?: {
      startTime: Date | null;
      endTime: Date | null;
      hours: string;
    }[];
  }) {
    const store = opts.decisions ?? [];
    const decisionQueries: { sql: string; limit?: number }[] = [];
    const list = (rows: unknown[]) => ({ findMany: async () => rows });
    return {
      decisionQueries,
      db: {
        query: {
          calendarEvents: list([
            {
              id: "ev-1",
              title: "Kundemøde",
              startTime: at("2026-11-27T09:00:00Z"),
              endTime: at("2026-11-27T10:00:00Z"),
              linkedProjectId: "p-1",
              responseStatus: "accepted",
            },
          ]),
          timeEntries: {
            findMany: async (q: { with?: unknown; orderBy?: unknown }) =>
              // Dagens poster med klokkeslæt; untimed (with) og historik
              // (orderBy) er tomme her
              q.with || q.orderBy ? [] : (opts.existing ?? []),
          },
          calendarMatchingRules: list([]),
          projects: list([{ id: "p-1", name: "Projekt", clientId: null }]),
          clients: list([]),
          timeSuggestionDecisions: {
            findMany: async (q: { where: unknown; limit?: number }) => {
              const { sql, params } = render(q.where);
              decisionQueries.push({ sql, limit: q.limit });
              // Som Postgres: uden nøglefilter kommer rækkerne i lagerets
              // rækkefølge, beskåret af et eventuelt loft
              const rows = sql.includes('"source_key" in')
                ? store.filter((d) => params.includes(d.sourceKey))
                : store;
              return q.limit ? rows.slice(0, q.limit) : rows;
            },
          },
        },
      } as never,
    };
  }

  it("en afvisning skjuler forslaget, også bag flere beslutninger end det gamle loft", async () => {
    const decisions = Array.from({ length: 2500 }, (_, i) => ({
      sourceKey: `calendar:other-${i}`,
    }));
    // Afvisningen ligger bagerst, efter 2400 andre beslutninger
    decisions.splice(2400, 0, { sourceKey: "calendar:ev-1" });
    const { db, decisionQueries } = fakeDb({ decisions });
    const r = await suggestDay(db, { userId: "u", orgId: null, date, now });
    expect(r.suggestions).toEqual([]);
    expect(decisionQueries).toHaveLength(1);
    expect(decisionQueries[0].limit).toBeUndefined();
  });

  it("uden beslutninger vises forslaget", async () => {
    const { db } = fakeDb({});
    const r = await suggestDay(db, { userId: "u", orgId: null, date, now });
    expect(r.suggestions.map((s) => s.key)).toEqual(["calendar:ev-1"]);
  });

  it("en post med start, men uden sluttid, tæller som ført (start + varighed)", async () => {
    const { db } = fakeDb({
      existing: [
        { startTime: at("2026-11-27T09:00:00Z"), endTime: null, hours: "1.00" },
      ],
    });
    const r = await suggestDay(db, { userId: "u", orgId: null, date, now });
    expect(r.suggestions).toEqual([]);
  });

  it("en kort post uden sluttid gør mødet til et forslag, der aldrig autoføres", async () => {
    const { db } = fakeDb({
      existing: [
        { startTime: at("2026-11-27T09:00:00Z"), endTime: null, hours: "0.25" },
      ],
    });
    const r = await suggestDay(db, { userId: "u", orgId: null, date, now });
    expect(r.suggestions).toHaveLength(1);
    expect(r.suggestions[0]).toMatchObject({
      needsReview: true,
      reason: { code: "overlapsLogged" },
    });
  });
});
