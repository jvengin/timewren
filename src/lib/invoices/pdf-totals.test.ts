import { describe, expect, it } from "vitest";
import { invoicePdfTotals } from "./pdf-totals";

describe("invoicePdfTotals", () => {
  it("lægger moms på linjernes sum, når virksomheden er momsregistreret", () => {
    const t = invoicePdfTotals({
      // Beløbet afviger bevidst fra linjerne: linjerne vinder.
      invoice: { amount: "999", lines: [{ amount: "600" }, { amount: "400" }] },
      companyProfile: { vatRegistered: true },
      template: { vatRate: "25.00", currency: "EUR" },
    });
    expect(t).toEqual({
      currency: "EUR",
      vatRate: 25,
      showVat: true,
      subtotal: 1000,
      vatAmount: 250,
      total: 1250,
    });
  });

  it("ingen moms uden momsregistrering; fakturaens beløb uden linjer", () => {
    const t = invoicePdfTotals({
      invoice: { amount: "850.50", lines: [] },
      companyProfile: { vatRegistered: false },
      template: { vatRate: "12.50", currency: null },
    });
    expect(t.showVat).toBe(false);
    expect(t.subtotal).toBe(850.5);
    expect(t.vatAmount).toBe(0);
    expect(t.total).toBe(850.5);
    expect(t.currency).toBe("DKK");
  });

  it("skabelonens sats; 25 % og DKK uden skabelon; kontoens valuta vinder", () => {
    expect(
      invoicePdfTotals({
        invoice: { amount: "100" },
        companyProfile: { vatRegistered: true },
        template: { vatRate: "12.50", currency: "SEK" },
      }).vatAmount,
    ).toBe(12.5);
    const none = invoicePdfTotals({
      invoice: { amount: "100" },
      companyProfile: { vatRegistered: true },
      template: null,
      currency: "USD",
    });
    expect(none.vatRate).toBe(25);
    expect(none.total).toBe(125);
    expect(none.currency).toBe("USD");
  });

  it("omvendt betalingspligt og eksport giver 0 % moms med påtegning (#1359)", () => {
    const base = {
      companyProfile: { vatRegistered: true },
      template: { vatRate: "25.00", currency: "EUR" },
    };
    const reverse = invoicePdfTotals({
      ...base,
      invoice: { amount: "1000", vatTreatment: "reverse_charge" },
    });
    expect(reverse).toMatchObject({
      vatRate: 0,
      showVat: true,
      vatAmount: 0,
      total: 1000,
      vatNote: "reverseCharge",
    });
    const exported = invoicePdfTotals({
      ...base,
      invoice: { amount: "1000", vatTreatment: "export" },
    });
    expect(exported).toMatchObject({ total: 1000, vatNote: "export" });
    // Standard og ukendte værdier: moms som før, ingen påtegning.
    for (const vatTreatment of [null, "standard", "bogus"]) {
      const t = invoicePdfTotals({
        ...base,
        invoice: { amount: "1000", vatTreatment },
      });
      expect(t.total).toBe(1250);
      expect(t.vatNote).toBeUndefined();
    }
  });

  it("uden momsregistrering ingen påtegning, uanset kundens momsbehandling", () => {
    const t = invoicePdfTotals({
      invoice: { amount: "1000", vatTreatment: "reverse_charge" },
      companyProfile: { vatRegistered: false },
      template: null,
    });
    expect(t.vatNote).toBeUndefined();
    expect(t.total).toBe(1000);
  });

  it("runder et halvt øre moms op, også når float-produktet ligger lige under", () => {
    // 906,25 × 0,24 % = 2,175 kr. præcis; float giver 217,49999999999997 øre.
    const t = invoicePdfTotals({
      invoice: { amount: "906.25" },
      companyProfile: { vatRegistered: true },
      template: { vatRate: "0.24", currency: "DKK" },
    });
    expect(t.vatAmount).toBe(2.18);
    expect(t.total).toBe(908.43);
  });

  it("momsen er altid den decimalt korrekte afrunding (heltalsreference)", () => {
    // Exact reference in integer øre: vat = S × R / 10000, half up.
    const rates = [24, 125, 625, 1000, 1250, 2200, 2500, 2550];
    const mismatches: string[] = [];
    for (const r of rates) {
      for (let s = 1; s <= 200_000; s += 7) {
        const exact = Math.floor((s * r * 2 + 10_000) / 20_000);
        const t = invoicePdfTotals({
          invoice: { amount: (s / 100).toFixed(2) },
          companyProfile: { vatRegistered: true },
          template: { vatRate: (r / 100).toFixed(2), currency: "DKK" },
        });
        if (Math.round(t.vatAmount * 100) !== exact) {
          mismatches.push(`${s / 100} @ ${r / 100} %`);
        }
      }
    }
    expect(mismatches).toEqual([]);
  });
});
