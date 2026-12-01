import { describe, expect, it } from "vitest";
import {
  autoApplicable,
  buildDaySuggestions,
  entrySpan,
  isAlreadyLogged,
  markUntimedDuplicates,
  matchTitle,
  mergeActivity,
  type ScoreInput,
} from "./score";

const t = (hhmm: string) => new Date(`2026-11-27T${hhmm}:00Z`);

const projects = [
  { id: "p-web", name: "Ny hjemmeside", clientId: "c-hansen" },
  { id: "p-seo", name: "SEO", clientId: "c-bager" },
];
const clients = [
  { id: "c-hansen", name: "Hansen Byg" },
  { id: "c-bager", name: "Bageriet" },
];

function input(over: Partial<ScoreInput> = {}): ScoreInput {
  return {
    events: [],
    activity: [],
    projects,
    clients,
    rules: [],
    history: [],
    existing: [],
    decided: new Set(),
    ...over,
  };
}

describe("matchTitle", () => {
  it("regel slår historik", () => {
    const m = matchTitle("Ugentlig standup", {
      projects,
      clients,
      rules: [{ pattern: "standup", projectId: "p-seo", clientId: null }],
      history: [
        { description: "Ugentlig standup", projectId: "p-web", clientId: null },
      ],
    });
    expect(m).toMatchObject({
      projectId: "p-seo",
      clientId: "c-bager",
      confidence: 85,
      reason: { code: "matchingRule" },
    });
  });

  it("entydig historik giver høj sikkerhed, blandet giver lavere", () => {
    const same = (projectId: string) => ({
      description: "Kundemøde",
      projectId,
      clientId: null,
    });
    const clear = matchTitle("kundemøde", {
      projects,
      clients,
      rules: [],
      history: [same("p-web"), same("p-web"), same("p-web")],
    });
    const mixed = matchTitle("Kundemøde", {
      projects,
      clients,
      rules: [],
      history: [same("p-web"), same("p-web"), same("p-seo"), same("p-seo")],
    });
    expect(clear.projectId).toBe("p-web");
    expect(clear.confidence).toBe(90);
    expect(clear.clientId).toBe("c-hansen");
    expect(mixed.confidence).toBeLessThan(clear.confidence);
    expect(mixed.reason.code).toBe("history");
  });

  it("projektnavn i titlen", () => {
    expect(
      matchTitle("Gennemgang af ny hjemmeside", {
        projects,
        clients,
        rules: [],
        history: [],
      }),
    ).toMatchObject({
      projectId: "p-web",
      confidence: 60,
      reason: { code: "nameInTitle" },
    });
  });

  it("klientnavn: kundens eneste projekt, ellers kun kunden", () => {
    expect(
      matchTitle("Opkald Bageriet", {
        projects,
        clients,
        rules: [],
        history: [],
      }),
    ).toMatchObject({
      projectId: "p-seo",
      clientId: "c-bager",
      confidence: 55,
    });
    expect(
      matchTitle("Opkald Bageriet", {
        projects: [
          ...projects,
          { id: "p-shop", name: "Webshop", clientId: "c-bager" },
        ],
        clients,
        rules: [],
        history: [],
      }),
    ).toMatchObject({ projectId: null, clientId: "c-bager", confidence: 50 });
  });

  it("intet match: lav sikkerhed, intet projekt", () => {
    expect(
      matchTitle("Tandlæge", { projects, clients, rules: [], history: [] }),
    ).toMatchObject({
      projectId: null,
      clientId: null,
      confidence: 25,
      reason: { code: "noMatch" },
    });
  });
});

describe("buildDaySuggestions", () => {
  it("springer afviste, korte, afslåede og allerede førte begivenheder over", () => {
    const out = buildDaySuggestions(
      input({
        events: [
          {
            id: "a",
            title: "Ny hjemmeside",
            start: t("09:00"),
            end: t("10:00"),
          },
          { id: "b", title: "Kort", start: t("10:00"), end: t("10:05") },
          {
            id: "c",
            title: "Afslået",
            start: t("11:00"),
            end: t("12:00"),
            responseStatus: "declined",
          },
          { id: "d", title: "Ført", start: t("13:00"), end: t("14:00") },
          { id: "e", title: "Afvist før", start: t("15:00"), end: t("16:00") },
        ],
        existing: [{ start: t("13:00"), end: t("13:50") }],
        decided: new Set(["calendar:e"]),
      }),
    );
    expect(out.map((s) => s.key)).toEqual(["calendar:a"]);
    expect(out[0]).toMatchObject({
      source: "calendar",
      hours: 1,
      projectId: "p-web",
      description: "Ny hjemmeside",
    });
  });

  it("koblet projekt er næsten sikkert; foreløbig svarer trækker ned", () => {
    const [linked, tentative] = buildDaySuggestions(
      input({
        events: [
          {
            id: "a",
            title: "X",
            start: t("08:00"),
            end: t("09:00"),
            linkedProjectId: "p-seo",
          },
          {
            id: "b",
            title: "Ny hjemmeside",
            start: t("09:00"),
            end: t("10:00"),
            responseStatus: "tentative",
          },
        ],
      }),
    );
    expect(linked.confidence).toBe(95);
    expect(linked.reason.code).toBe("linkedProject");
    expect(tentative.confidence).toBe(50);
  });

  it("aktivitet slås sammen, kalender vinder ved overlap", () => {
    const out = buildDaySuggestions(
      input({
        events: [
          { id: "m", title: "Møde", start: t("09:00"), end: t("10:00") },
        ],
        activity: [
          {
            source: "browser",
            label: "github.com",
            start: t("09:10"),
            end: t("09:50"),
          },
          {
            source: "browser",
            label: "seo",
            start: t("11:00"),
            end: t("11:20"),
          },
          {
            source: "browser",
            label: "seo",
            start: t("11:22"),
            end: t("11:40"),
          },
        ],
      }),
    );
    expect(out.map((s) => s.key)).toEqual([
      "calendar:m",
      `browser:seo:${t("11:00").toISOString()}`,
    ]);
    expect(out[1].hours).toBeCloseTo(0.67, 2);
    // navnematch 60 minus 10 for aktivitet
    expect(out[1]).toMatchObject({ projectId: "p-seo", confidence: 50 });
  });
});

describe("hjælpere", () => {
  it("isAlreadyLogged ved over halv dækning", () => {
    expect(
      isAlreadyLogged(t("09:00"), t("10:00"), [
        { start: t("09:00"), end: t("09:20") },
      ]),
    ).toBe(false);
    expect(
      isAlreadyLogged(t("09:00"), t("10:00"), [
        { start: t("08:30"), end: t("09:40") },
      ]),
    ).toBe(true);
  });

  it("mergeActivity respekterer mellemrum over 5 min", () => {
    const merged = mergeActivity([
      { source: "desktop", label: "Figma", start: t("09:00"), end: t("09:30") },
      { source: "desktop", label: "Figma", start: t("09:40"), end: t("10:00") },
    ]);
    expect(merged).toHaveLength(2);
  });

  it("autoApplicable: standard fra, ellers tærskel og projekt/klient krævet", () => {
    const s = buildDaySuggestions(
      input({
        events: [
          {
            id: "a",
            title: "X",
            start: t("08:00"),
            end: t("09:00"),
            linkedProjectId: "p-seo",
          },
          { id: "b", title: "Tandlæge", start: t("09:00"), end: t("10:00") },
        ],
      }),
    );
    expect(autoApplicable(s, null)).toEqual([]);
    expect(autoApplicable(s, 90).map((x) => x.key)).toEqual(["calendar:a"]);
    expect(autoApplicable(s, 10).map((x) => x.key)).toEqual(["calendar:a"]);
  });

  it("samme møde i to kalendere vises og føres kun én gang", () => {
    const s = buildDaySuggestions(
      input({
        events: [
          {
            id: "google",
            title: "Kundemøde",
            start: t("10:00"),
            end: t("11:00"),
            linkedProjectId: "p-seo",
          },
          {
            id: "outlook",
            title: "Kundemøde",
            start: t("10:00"),
            end: t("11:00"),
            linkedProjectId: "p-seo",
          },
        ],
      }),
    );
    expect(s.map((x) => x.key)).toEqual(["calendar:google"]);
    expect(autoApplicable(s, 80)).toHaveLength(1);
  });

  it("autoApplicable fører aldrig to overlappende forslag; det sikreste vinder", () => {
    const s = buildDaySuggestions(
      input({
        rules: [{ pattern: "standup", projectId: "p-web", clientId: null }],
        events: [
          {
            id: "rule",
            title: "Standup",
            start: t("09:00"),
            end: t("10:00"),
          },
          {
            id: "linked",
            title: "Workshop",
            start: t("09:30"),
            end: t("10:30"),
            linkedProjectId: "p-seo",
          },
          {
            id: "later",
            title: "Opfølgning",
            start: t("10:30"),
            end: t("11:00"),
            linkedProjectId: "p-seo",
          },
        ],
      }),
    );
    expect(s).toHaveLength(3);
    expect(autoApplicable(s, 80).map((x) => x.key)).toEqual([
      "calendar:linked",
      "calendar:later",
    ]);
  });

  it("en post uden klokkeslæt på samme projekt blokerer autoføring", () => {
    const events = [
      {
        id: "m",
        title: "Statusmøde",
        start: t("13:00"),
        end: t("14:00"),
        linkedProjectId: "p-seo",
      },
    ];
    const plain = buildDaySuggestions(input({ events }));
    expect(autoApplicable(plain, 80)).toHaveLength(1);

    const s = buildDaySuggestions(
      input({
        events,
        untimed: [
          { description: "Møde", projectId: "p-seo", clientId: "c-bager" },
        ],
      }),
    );
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({
      needsReview: true,
      reason: { code: "loggedWithoutTime" },
    });
    expect(s[0].confidence).toBeLessThan(50);
    expect(autoApplicable(s, 50)).toEqual([]);
  });

  it("en post uden klokkeslæt med samme tekst blokerer også", () => {
    const s = buildDaySuggestions(
      input({
        events: [
          {
            id: "m",
            title: "Statusmøde",
            start: t("13:00"),
            end: t("14:00"),
            linkedProjectId: "p-web",
          },
        ],
        untimed: [
          { description: "statusmøde", projectId: null, clientId: null },
        ],
      }),
    );
    expect(s[0].needsReview).toBe(true);
  });

  it("markUntimedDuplicates fanger et projekt, AI har sat bagefter", () => {
    const s = markUntimedDuplicates(
      [
        {
          key: "calendar:x",
          source: "calendar",
          start: t("08:00"),
          end: t("09:00"),
          hours: 1,
          description: "Noget",
          projectId: "p-web",
          clientId: "c-hansen",
          confidence: 75,
          reason: { code: "ai" },
        },
      ],
      [{ description: null, projectId: "p-web", clientId: null }],
    );
    expect(s[0].needsReview).toBe(true);
    expect(autoApplicable(s, 50)).toEqual([]);
  });

  it("en post uden klokkeslæt på samme kunde uden projekt blokerer også", () => {
    const events = [
      {
        id: "m",
        title: "Workshop om forsiden",
        start: t("13:00"),
        end: t("14:00"),
        linkedProjectId: "p-web",
      },
    ];
    const s = buildDaySuggestions(
      input({
        events,
        untimed: [
          {
            description: "Kundearbejde",
            projectId: null,
            clientId: "c-hansen",
          },
        ],
      }),
    );
    expect(s[0]).toMatchObject({
      needsReview: true,
      reason: { code: "loggedWithoutTime" },
    });
    expect(autoApplicable(s, 50)).toEqual([]);

    // En anden kundes post påvirker ikke forslaget
    const other = buildDaySuggestions(
      input({
        events,
        untimed: [
          { description: "Kundearbejde", projectId: null, clientId: "c-bager" },
        ],
      }),
    );
    expect(autoApplicable(other, 80)).toHaveLength(1);
  });
});

describe("overlap med allerede ført tid", () => {
  const linked = (id: string, start: string, end: string) => ({
    id,
    title: "Møde",
    start: t(start),
    end: t(end),
    linkedProjectId: "p-web",
  });

  it("et forslag, der delvist overlapper ført tid, føres aldrig automatisk", () => {
    // 09:00–10:00 er ført (fx af en tidligere kørsel); mødet 09:45–10:45
    // var i gang dengang og overlapper kun 15 min
    const s = buildDaySuggestions(
      input({
        events: [linked("b", "09:45", "10:45")],
        existing: [{ start: t("09:00"), end: t("10:00") }],
      }),
    );
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({
      needsReview: true,
      reason: { code: "overlapsLogged" },
    });
    expect(autoApplicable(s, 50)).toEqual([]);
  });

  it("en post med start, men uden sluttid, dækker start + varighed", () => {
    // 10:00 / 1 t uden sluttid (API, MCP, import) og mødet 10–11
    const existing = [{ start: t("10:00"), end: null, hours: 1 }];
    expect(isAlreadyLogged(t("10:00"), t("11:00"), existing)).toBe(true);
    expect(isAlreadyLogged(t("11:00"), t("12:00"), existing)).toBe(false);
    const s = buildDaySuggestions(
      input({ events: [linked("a", "10:00", "11:00")], existing }),
    );
    expect(s).toEqual([]);
    // Delvist overlap (10:30–11:30) vises, men føres aldrig automatisk
    const partial = buildDaySuggestions(
      input({ events: [linked("b", "10:45", "11:45")], existing }),
    );
    expect(partial).toHaveLength(1);
    expect(partial[0].needsReview).toBe(true);
    expect(autoApplicable(partial, 50)).toEqual([]);
  });

  it("uden sluttid og varighed dækker posten resten af sin dag", () => {
    const existing = [
      { start: t("15:00"), end: null, hours: null, dayEnd: t("23:00") },
    ];
    expect(entrySpan(existing[0])).toEqual({
      start: t("15:00"),
      end: t("23:00"),
    });
    expect(isAlreadyLogged(t("16:00"), t("17:00"), existing)).toBe(true);
    expect(isAlreadyLogged(t("09:00"), t("10:00"), existing)).toBe(false);
    // Uden starttid kan posten ikke tidsmatches (det klarer untimed)
    expect(entrySpan({ start: null, end: null, hours: 2 })).toBeNull();
  });

  it("tid, der kun støder op til ført tid, kan stadig føres", () => {
    const s = buildDaySuggestions(
      input({
        events: [linked("b", "10:00", "11:00")],
        existing: [{ start: t("09:00"), end: t("10:00") }],
      }),
    );
    expect(autoApplicable(s, 80)).toHaveLength(1);
  });
});
