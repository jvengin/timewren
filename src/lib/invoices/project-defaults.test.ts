import { describe, expect, it } from "vitest";
import {
  invoiceNotesWithProjectDefault,
  projectOrClientTerms,
  singleProjectDefaults,
} from "./project-defaults";

const danfoss = {
  projectId: "p-danfoss",
  project: { paymentTermsDays: 77, invoiceNote: "Danfoss (Alsmart MBD)" },
};
const vestas = {
  projectId: "p-vestas",
  project: { paymentTermsDays: 65, invoiceNote: "Work order 20260831" },
};

describe("singleProjectDefaults", () => {
  it("bruger projektet når alle poster er fra det", () => {
    expect(singleProjectDefaults([danfoss, danfoss])).toEqual({
      paymentTermsDays: 77,
      invoiceNote: "Danfoss (Alsmart MBD)",
    });
  });

  it("giver null ved blandede projekter", () => {
    expect(singleProjectDefaults([danfoss, vestas])).toBeNull();
  });

  it("giver null når en post mangler projekt eller listen er tom", () => {
    expect(
      singleProjectDefaults([danfoss, { projectId: null, project: null }]),
    ).toBeNull();
    expect(singleProjectDefaults([])).toBeNull();
  });

  it("behandler en tom fakturatekst som ingen", () => {
    expect(
      singleProjectDefaults([
        {
          projectId: "p",
          project: { paymentTermsDays: null, invoiceNote: "  " },
        },
      ]),
    ).toEqual({ paymentTermsDays: null, invoiceNote: null });
  });
});

describe("projectOrClientTerms", () => {
  const project = { paymentTermsDays: 77, invoiceNote: null };

  it("foretrækker projektets betingelser", () => {
    expect(projectOrClientTerms(project, 30)).toBe(77);
  });

  it("falder tilbage til kunden, ellers null (skabelon → 14)", () => {
    expect(projectOrClientTerms(null, 30)).toBe(30);
    expect(
      projectOrClientTerms({ paymentTermsDays: null, invoiceNote: null }, 30),
    ).toBe(30);
    expect(projectOrClientTerms(null, null)).toBeNull();
  });

  it("respekterer 0 dage (kontant) på projektet", () => {
    expect(
      projectOrClientTerms({ paymentTermsDays: 0, invoiceNote: null }, 30),
    ).toBe(0);
  });
});

describe("invoiceNotesWithProjectDefault", () => {
  const project = {
    paymentTermsDays: null,
    invoiceNote: "Danfoss (Alsmart MBD)",
  };

  it("bruger den indtastede bemærkning", () => {
    expect(invoiceNotesWithProjectDefault("November", project)).toBe(
      "November",
    );
  });

  it("bruger projektets tekst når intet er indtastet", () => {
    expect(invoiceNotesWithProjectDefault(undefined, project)).toBe(
      "Danfoss (Alsmart MBD)",
    );
    expect(invoiceNotesWithProjectDefault("  ", project)).toBe(
      "Danfoss (Alsmart MBD)",
    );
  });

  it("giver undefined uden tekst nogen steder", () => {
    expect(invoiceNotesWithProjectDefault(undefined, null)).toBeUndefined();
  });
});
