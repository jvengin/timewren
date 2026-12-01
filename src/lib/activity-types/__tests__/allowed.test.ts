import { describe, expect, it } from "vitest";
import {
  type ActivityPicker,
  activitiesForProject,
  initialTimerActivity,
  isActivityAllowed,
  keepsCurrentActivity,
  suggestActivity,
} from "../allowed";

describe("initialTimerActivity (gem-dialogen efter stop)", () => {
  const picker: ActivityPicker = {
    types: [
      { id: "vat", name: "Moms", color: "#222222", isDefault: true },
      { id: "payroll", name: "Løn", color: "#333333", isDefault: false },
    ],
    allowedByProject: { restricted: ["payroll"] },
  };

  it('et bevidst "ingen" står, selv med en sidst brugt aktivitet', () => {
    expect(
      initialTimerActivity({
        picker,
        projectId: "p1",
        current: null,
        chosen: true,
        lastUsed: "payroll",
      }),
    ).toBeNull();
  });

  it("uden eget valg forvælges den sidst brugte", () => {
    expect(
      initialTimerActivity({
        picker,
        projectId: "p1",
        current: null,
        chosen: false,
        lastUsed: "payroll",
      }),
    ).toBe("payroll");
  });

  it("et valg, projektet ikke tillader, giver et forslag i stedet", () => {
    expect(
      initialTimerActivity({
        picker,
        projectId: "restricted",
        current: "vat",
        chosen: true,
        lastUsed: "payroll",
      }),
    ).toBe("payroll");
  });
});

describe("keepsCurrentActivity (redigering)", () => {
  const base = {
    picker: {
      types: [
        { id: "vat", name: "Moms", color: "#222222", isDefault: false },
        { id: "payroll", name: "Løn", color: "#333333", isDefault: false },
      ],
      allowedByProject: { restricted: ["payroll"], old: ["payroll"] },
    } satisfies ActivityPicker,
    value: "vat",
    current: { id: "vat" },
  };

  it("beholder en ikke-tilladt aktivitet på postens eget projekt", () => {
    expect(
      keepsCurrentActivity({
        ...base,
        projectId: "old",
        currentProjectId: "old",
      }),
    ).toBe(true);
  });

  it("rydder en aktiv aktivitet, det nye projekt ikke tillader", () => {
    expect(
      keepsCurrentActivity({
        ...base,
        projectId: "restricted",
        currentProjectId: "open",
      }),
    ).toBe(false);
  });

  it("beholder en arkiveret aktivitet efter projektskift", () => {
    expect(
      keepsCurrentActivity({
        ...base,
        value: "archived",
        current: { id: "archived" },
        projectId: "restricted",
        currentProjectId: "open",
      }),
    ).toBe(true);
  });

  it("gælder kun postens egen aktivitet", () => {
    expect(
      keepsCurrentActivity({
        ...base,
        value: "payroll",
        projectId: "old",
        currentProjectId: "old",
      }),
    ).toBe(false);
  });
});

const picker: ActivityPicker = {
  types: [
    {
      id: "bookkeeping",
      name: "Bogføring",
      color: "#111111",
      isDefault: false,
    },
    { id: "vat", name: "Moms", color: "#222222", isDefault: true },
    { id: "payroll", name: "Løn", color: "#333333", isDefault: false },
  ],
  allowedByProject: { "project-restricted": ["bookkeeping", "payroll"] },
};

describe("activitiesForProject", () => {
  it("et projekt uden liste og tid uden projekt tilbyder alle", () => {
    expect(activitiesForProject(picker, "project-open")).toHaveLength(3);
    expect(activitiesForProject(picker, null)).toHaveLength(3);
  });

  it("et projekt med liste tilbyder kun de tilladte", () => {
    expect(
      activitiesForProject(picker, "project-restricted").map((t) => t.id),
    ).toEqual(["bookkeeping", "payroll"]);
  });

  it("uden data: ingen valg", () => {
    expect(activitiesForProject(undefined, "x")).toEqual([]);
  });
});

describe("isActivityAllowed", () => {
  it("ingen aktivitet er altid tilladt", () => {
    expect(isActivityAllowed(picker, "project-restricted", null)).toBe(true);
  });

  it("afviser en aktivitet, projektet ikke tillader", () => {
    expect(isActivityAllowed(picker, "project-restricted", "vat")).toBe(false);
    expect(isActivityAllowed(picker, "project-open", "vat")).toBe(true);
  });
});

describe("suggestActivity", () => {
  it("beholder det aktuelle valg, når det er tilladt", () => {
    expect(
      suggestActivity({
        picker,
        projectId: "project-open",
        current: "payroll",
        lastUsed: "bookkeeping",
      }),
    ).toBe("payroll");
  });

  it("bruger den sidst brugte på projektet", () => {
    expect(
      suggestActivity({
        picker,
        projectId: "project-open",
        lastUsed: "bookkeeping",
      }),
    ).toBe("bookkeeping");
  });

  it("falder tilbage til standardtypen, hvis den er tilladt", () => {
    expect(suggestActivity({ picker, projectId: "project-open" })).toBe("vat");
    expect(
      suggestActivity({ picker, projectId: "project-restricted" }),
    ).toBeNull();
  });

  it("forvælger aldrig en aktivitet, projektet ikke tillader", () => {
    expect(
      suggestActivity({
        picker,
        projectId: "project-restricted",
        current: "vat",
        lastUsed: "vat",
      }),
    ).toBeNull();
  });
});
