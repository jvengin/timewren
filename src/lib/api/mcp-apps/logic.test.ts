import { describe, expect, it } from "vitest";
import { buildKlippekortStatus, klippekortSummary } from "./klippekort-status";
import {
  negotiationSessionId,
  resolveUiSupport,
  uiFromSessionId,
} from "./request-context";
import { clientUiSupport, toolUiMeta, UI_EXTENSION_ID } from "./ui-extension";
import {
  buildWeekTimesheet,
  isoWeekOf,
  weekInstantBounds,
  weekRange,
  weekTimesheetSummary,
} from "./week-timesheet";

const MIME = "text/html;profile=mcp-app";

describe("clientUiSupport", () => {
  it("læser udvidelsen fra initialize", () => {
    expect(
      clientUiSupport({
        method: "initialize",
        params: {
          capabilities: {
            extensions: { [UI_EXTENSION_ID]: { mimeTypes: [MIME] } },
          },
        },
      }),
    ).toBe(true);
    expect(
      clientUiSupport({ method: "initialize", params: { capabilities: {} } }),
    ).toBe(false);
  });

  it("afviser en klient, der kun kan andre MIME-typer", () => {
    expect(
      clientUiSupport({
        method: "initialize",
        params: {
          capabilities: {
            extensions: { [UI_EXTENSION_ID]: { mimeTypes: ["text/x-other"] } },
          },
        },
      }),
    ).toBe(false);
  });

  it("kræver en mimeTypes-liste (SEP-1865)", () => {
    const init = (ext: unknown) => ({
      method: "initialize",
      params: { capabilities: { extensions: { [UI_EXTENSION_ID]: ext } } },
    });
    expect(clientUiSupport(init({}))).toBe(false);
    expect(clientUiSupport(init({ mimeTypes: MIME }))).toBe(false);
  });

  it("læser 2026-07-28-envelopen på et almindeligt kald", () => {
    const msg = (caps: unknown) => ({
      method: "tools/list",
      params: { _meta: { "io.modelcontextprotocol/clientCapabilities": caps } },
    });
    expect(
      clientUiSupport(
        msg({ extensions: { [UI_EXTENSION_ID]: { mimeTypes: [MIME] } } }),
      ),
    ).toBe(true);
    expect(clientUiSupport(msg({}))).toBe(false);
  });

  it("er ukendt for stateless 2025-kald og ugyldige beskeder", () => {
    expect(
      clientUiSupport({ method: "tools/list", params: {} }),
    ).toBeUndefined();
    expect(clientUiSupport(undefined)).toBeUndefined();
    expect(clientUiSupport("x")).toBeUndefined();
    expect(clientUiSupport([{ method: "tools/call" }])).toBeUndefined();
  });

  it("session-id'et bærer svaret fra initialize", () => {
    expect(uiFromSessionId(negotiationSessionId(true))).toBe(true);
    expect(uiFromSessionId(negotiationSessionId(false))).toBe(false);
    expect(negotiationSessionId(true)).not.toBe(negotiationSessionId(true));
    // Fremmede eller forvanskede id'er er ukendte.
    expect(uiFromSessionId(null)).toBeUndefined();
    expect(uiFromSessionId("abc")).toBeUndefined();
    expect(uiFromSessionId("tt-ui2.x")).toBeUndefined();
    expect(uiFromSessionId("tt-ui1x")).toBeUndefined();
    // Beskedens egne capabilities vinder over session-id'et.
    const envelope = {
      method: "tools/list",
      params: {
        _meta: { "io.modelcontextprotocol/clientCapabilities": {} },
      },
    };
    expect(resolveUiSupport(envelope, negotiationSessionId(true))).toBe(false);
    expect(
      resolveUiSupport({ method: "tools/list" }, negotiationSessionId(false)),
    ).toBe(false);
    expect(resolveUiSupport({ method: "tools/list" }, null)).toBeUndefined();
  });

  it("toolUiMeta sætter både SEP-1865-formen og den flade nøgle", () => {
    expect(toolUiMeta("ui://x")).toEqual({
      ui: { resourceUri: "ui://x", visibility: ["model", "app"] },
      "ui/resourceUri": "ui://x",
    });
  });
});

describe("week timesheet", () => {
  it("finder mandag til søndag og ISO-ugen", () => {
    expect(weekRange("2026-11-26")).toEqual({
      weekStart: "2026-11-23",
      weekEnd: "2026-11-29",
    });
    expect(weekRange("2026-11-29").weekStart).toBe("2026-11-23");
    expect(isoWeekOf("2026-11-23")).toEqual({ week: 48, year: 2026 });
    // 1. januar 2027 er en fredag: ugen hører til 2026 (uge 53).
    expect(isoWeekOf("2027-01-01")).toEqual({ week: 53, year: 2026 });
    expect(isoWeekOf("2024-12-30")).toEqual({ week: 1, year: 2025 });
  });

  it("bruger dagens uge i dansk tid uden eller med ugyldig dato", () => {
    // 23:30 UTC søndag er mandag i København.
    const now = new Date("2026-11-29T23:30:00Z");
    expect(weekRange(undefined, now).weekStart).toBe("2026-11-30");
    expect(weekRange("not-a-date", now).weekStart).toBe("2026-11-30");
  });

  it("henter ugen i danske døgn, så en post kl. 00.30 mandag ikke falder ud", () => {
    // Vintertid (UTC+1): uge 48 2026 går fra 22/11 23:00Z (inkl.) til
    // 29/11 23:00Z (ekskl.).
    const bounds = weekInstantBounds("2026-11-23", "2026-11-29");
    expect(bounds).toEqual({
      startDate: "2026-11-22T23:00:00.000Z",
      endBefore: "2026-11-29T23:00:00.000Z",
    });
    const early = "2026-11-22T23:30:00.000Z";
    expect(early >= bounds.startDate).toBe(true);
    // Den foregående uge slutter før posten, og den tæller med i den nye.
    expect(
      early >= weekInstantBounds("2026-11-16", "2026-11-22").endBefore,
    ).toBe(true);
    // Tilstødende uger mødes i samme øjeblik, så en post med mikrosekunder
    // lige før næste uge (22:59:59.999500Z) hører til netop én af dem.
    expect(weekInstantBounds("2026-11-30", "2026-12-06").startDate).toBe(
      bounds.endBefore,
    );
    const sheet = buildWeekTimesheet(
      [{ id: "a", hours: "1", date: new Date(early) }],
      "2026-11-23",
    );
    expect(sheet.days[0].hours).toBe(1);
    expect(sheet.totalHours).toBe(1);
    // Sommertid (UTC+2).
    expect(weekInstantBounds("2026-06-01", "2026-06-07")).toEqual({
      startDate: "2026-05-31T22:00:00.000Z",
      endBefore: "2026-06-07T22:00:00.000Z",
    });
  });

  it("grupperer pr. dag og summerer timer", () => {
    const sheet = buildWeekTimesheet(
      [
        {
          id: "a",
          hours: "1.25",
          date: new Date("2026-11-23T00:00:00Z"),
          isBillable: true,
          description: "Kode",
          project: { name: "Web", client: { name: "Bageriet" } },
        },
        {
          id: "b",
          hours: 2,
          date: "2026-11-23",
          startTime: "2026-11-23T07:00:00Z",
          isBillable: false,
        },
        // Kl. 23:30 UTC søndag er mandag i København: uden for ugen.
        { id: "c", hours: "3", date: new Date("2026-11-29T23:30:00Z") },
        { id: "d", hours: "0.5", date: "2026-11-29", isBilled: true },
      ],
      "2026-11-23",
    );
    expect(sheet.days).toHaveLength(7);
    expect(sheet.days[0].hours).toBe(3.25);
    expect(sheet.days[0].entries[0].clientName).toBe("Bageriet");
    expect(sheet.days[6].entries[0]).toMatchObject({ id: "d", isBilled: true });
    expect(sheet.totalHours).toBe(3.75);
    expect(sheet.billableHours).toBe(1.25);
    expect(sheet.entryCount).toBe(3);
    expect(sheet.previousWeek).toBe("2026-11-16");
    expect(sheet.nextWeek).toBe("2026-11-30");
    const text = weekTimesheetSummary(sheet);
    expect(text).toContain("Week 48 2026 (2026-11-23 to 2026-11-29): 3.75 h");
    expect(text).toContain("Mon 2026-11-23: 3.25 h (2)");
    expect(text).not.toContain("first 1000");
    expect(weekTimesheetSummary({ ...sheet, truncated: true })).toContain(
      "first 1000",
    );
  });
});

describe("klippekort status", () => {
  const now = new Date("2026-11-28T12:00:00Z");

  it("bruger appens saldoregel og sorterer det mest akutte først", () => {
    const status = buildKlippekortStatus(
      [
        { id: "ok", name: "A", totalHours: "40", remainingHours: "30" },
        { id: "low", name: "B", totalHours: "20", remainingHours: "3" },
        { id: "crit", name: "C", totalHours: "10", remainingHours: "0.5" },
      ],
      now,
    );
    expect(status.cards.map((c) => [c.id, c.level])).toEqual([
      ["crit", "critical"],
      ["low", "low"],
      ["ok", "ok"],
    ]);
    expect(status.cards[1].percentRemaining).toBe(15);
    expect(status.lowThresholdPercent).toBe(20);
    expect(status.attentionCount).toBe(2);
  });

  it("sætter et udløbet kort før gyldige kort med lav procent, men efter kritiske", () => {
    const status = buildKlippekortStatus(
      [
        { id: "ok25", name: "A", totalHours: "40", remainingHours: "10" },
        {
          id: "expired",
          name: "B",
          totalHours: "10",
          remainingHours: "10",
          expiryDate: "2026-11-01T00:00:00Z",
        },
        { id: "crit", name: "C", totalHours: "10", remainingHours: "0.5" },
      ],
      now,
    );
    expect(status.cards.map((c) => c.id)).toEqual(["crit", "expired", "ok25"]);
    expect(status.attentionCount).toBe(2);
  });

  it("tåler en ugyldig udløbsdato", () => {
    const [card] = buildKlippekortStatus(
      [{ id: "x", totalHours: 5, expiryDate: "ikke en dato" }],
      now,
    ).cards;
    expect(card).toMatchObject({ expiryDate: null, isExpired: false });
  });

  it("udleder resterende timer og markerer udløbne kort", () => {
    const [card] = buildKlippekortStatus(
      [
        {
          id: "x",
          name: "10 t",
          client: { name: "Bageriet" },
          totalHours: 10,
          usedHours: "4",
          remainingHours: null,
          expiryDate: new Date("2026-11-27T00:00:00Z"),
        },
      ],
      now,
    ).cards;
    expect(card).toMatchObject({
      remainingHours: 6,
      percentRemaining: 60,
      isExpired: true,
      expiryDate: "2026-11-27",
      clientName: "Bageriet",
    });
  });

  it("holder procenten inden for 0-100 ved overtræk", () => {
    const [card] = buildKlippekortStatus(
      [{ id: "y", totalHours: "10", remainingHours: "-2" }],
      now,
    ).cards;
    expect(card.percentRemaining).toBe(0);
    expect(card.level).toBe("critical");
  });

  it("tekstresultatet beskriver hvert kort", () => {
    expect(
      klippekortSummary({
        cards: [],
        lowThresholdPercent: 20,
        attentionCount: 0,
      }),
    ).toBe("No prepaid packages (klippekort).");
    const text = klippekortSummary(
      buildKlippekortStatus(
        [
          {
            id: "z",
            name: "20 t",
            client: { name: "Bageriet" },
            totalHours: "20",
            remainingHours: "3",
            expiryDate: "2027-01-31",
          },
        ],
        now,
      ),
    );
    expect(text).toContain(
      "Bageriet / 20 t: 3.00 of 20.00 h left (15%, low, expires 2027-01-31)",
    );
  });
});
