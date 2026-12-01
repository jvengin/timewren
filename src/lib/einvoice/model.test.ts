import { describe, expect, it } from "vitest";
import { invoicePdfTotals } from "@/lib/invoices/pdf-totals";
import { FIXTURES } from "./__fixtures__/sources";
import { countryToIso } from "./country";
import { parsePeppolId } from "./identifiers";
import {
  buildEInvoice,
  copenhagenDate,
  type EInvoice,
  type EInvoiceSource,
} from "./model";
import { eInvoiceFileName, renderEInvoice } from "./render";
import { escapeXml } from "./xml";

function built(source: EInvoiceSource): EInvoice {
  const result = buildEInvoice(source);
  if (!result.ok) throw new Error(result.issues.join(", "));
  return result.invoice;
}

function withClient(
  base: EInvoiceSource,
  client: Partial<EInvoiceSource["client"]>,
): EInvoiceSource {
  return { ...base, client: { ...base.client, ...client } };
}

const standard = FIXTURES["dk-standard-klippekort"];

describe("buildEInvoice", () => {
  it("matches the PDF totals: lines are the subtotal, 25 % VAT on top", () => {
    const doc = built(standard);
    expect(doc.totals).toEqual({
      lineTotal: 13497.5,
      taxAmount: 3374.38,
      payable: 16871.88,
    });
    expect(doc.vat).toEqual({ category: "S", rate: 25 });
  });

  it("bills time and klippekort lines in hours and other lines as units", () => {
    const doc = built(standard);
    expect(doc.lines.map((l) => l.unitCode)).toEqual([
      "HUR",
      "HUR",
      "HUR",
      "C62",
    ]);
    expect(doc.lines[2]).toMatchObject({ quantity: 10, unitPrice: 1000 });
  });

  it("zeroes VAT for reverse charge and carries both VAT numbers", () => {
    const doc = built(FIXTURES["eu-reverse-charge"]);
    expect(doc.vat).toEqual({ category: "AE", rate: 0 });
    expect(doc.totals.payable).toBe(3200);
    expect(doc.seller.vatId).toBe("DK12345674");
    expect(doc.buyer.vatId).toBe("DE123456789");
    expect(doc.buyer.countryCode).toBe("DE");
  });

  it("refuses reverse charge without the buyer's VAT number", () => {
    const result = buildEInvoice(
      withClient(FIXTURES["eu-reverse-charge"], { cvrNumber: "123456789" }),
    );
    expect(result).toEqual({ ok: false, issues: ["buyerVatIdMissing"] });
  });

  it("keeps a non-VAT tax number (US EIN) off the invoice", () => {
    const doc = built(FIXTURES["export-outside-eu"]);
    expect(doc.vat.category).toBe("G");
    expect(doc.buyer.vatId).toBeNull();
  });

  it("uses category O without VAT numbers when the seller is not VAT registered", () => {
    const doc = built(FIXTURES["seller-not-vat-registered"]);
    expect(doc.vat).toEqual({ category: "O", rate: 0 });
    expect(doc.seller.vatId).toBeNull();
    expect(doc.buyer.vatId).toBeNull();
    expect(doc.totals.payable).toBe(750);
  });

  it("writes a credit note with positive amounts and the original's number", () => {
    const doc = built(FIXTURES["credit-note"]);
    expect(doc.type).toBe("credit_note");
    expect(doc.precedingInvoiceNumber).toBe("2026-0042");
    expect(doc.lines[0]).toMatchObject({
      quantity: 1.5,
      unitPrice: 850,
      lineAmount: 1275,
    });
    expect(doc.totals.payable).toBe(1593.75);
  });

  it("refuses a credit note that does not name its original", () => {
    const source = FIXTURES["credit-note"];
    const result = buildEInvoice({
      ...source,
      invoice: { ...source.invoice, relatedInvoiceNumber: null },
    });
    expect(result).toEqual({
      ok: false,
      issues: ["creditNoteWithoutOriginal"],
    });
  });

  it("keeps quantity x price equal to the stored amount", () => {
    const doc = built(FIXTURES["rounding-and-discount"]);
    // 0.33 x 799.99 = 263.9967 -> 264.00 holds as is.
    expect(doc.lines[0]).toMatchObject({ quantity: 0.33, unitPrice: 799.99 });
    // A discount has a positive price and a negative quantity (BR-27).
    expect(doc.lines[1]).toMatchObject({
      quantity: -1,
      unitPrice: 100,
      lineAmount: -100,
    });
    expect(doc.totals).toEqual({
      lineTotal: 164,
      taxAmount: 41,
      payable: 205,
    });
  });

  it("derives a price when the stored figures do not multiply", () => {
    const doc = built({
      ...standard,
      invoice: {
        ...standard.invoice,
        lines: [
          {
            description: "Rettet beløb",
            quantity: "3",
            unitPrice: "100.00",
            amount: "310.00",
          },
          {
            description: "Skævt beløb",
            quantity: "333",
            unitPrice: "0.00",
            amount: "1.01",
          },
        ],
      },
    });
    expect(doc.lines[0]).toMatchObject({ quantity: 3, unitPrice: 103.3333 });
    // 1.01 / 333 has no four-decimal price that multiplies back: 1 x amount.
    expect(doc.lines[1]).toMatchObject({ quantity: 1, unitPrice: 1.01 });
    for (const l of doc.lines) {
      expect(Math.round(l.quantity * l.unitPrice * 100) / 100).toBe(
        l.lineAmount,
      );
    }
  });

  it("writes one line from the invoice amount when there are no lines", () => {
    const doc = built(FIXTURES["dk-public-gln"]);
    expect(doc.lines).toHaveLength(1);
    expect(doc.lines[0].lineAmount).toBe(2400);
    expect(doc.buyer.gln).toBe("5798000000001");
    expect(doc.buyerReference).toBe("ATT-4711");
    expect(doc.payment).toBeNull();
  });

  it("reports a Danish seller without CVR", () => {
    const result = buildEInvoice({
      ...standard,
      seller: {
        ...(standard.seller as object),
        cvrNumber: null,
      } as EInvoiceSource["seller"],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues).toContain("sellerCvrMissing");
  });

  describe("the seller's VAT number follows the national rules", () => {
    const withSeller = (s: Partial<NonNullable<EInvoiceSource["seller"]>>) =>
      buildEInvoice({
        ...standard,
        seller: {
          ...(standard.seller as object),
          ...s,
        } as EInvoiceSource["seller"],
      });
    const norway = FIXTURES["seller-norway"];

    it("adds MVA to a Norwegian VAT number (NO-R-001)", () => {
      expect(built(norway).seller.vatId).toBe("NO923609016MVA");
      const withMva = {
        ...norway,
        seller: { ...(norway.seller as object), vatNumber: "NO923609016MVA" },
      } as EInvoiceSource;
      expect(built(withMva).seller.vatId).toBe("NO923609016MVA");
    });

    it("refuses a Norwegian VAT number with a wrong check digit", () => {
      const result = buildEInvoice({
        ...norway,
        seller: { ...(norway.seller as object), vatNumber: "NO923609017" },
      } as EInvoiceSource);
      expect(result).toEqual({ ok: false, issues: ["sellerVatIdInvalid"] });
    });

    it("refuses a Swedish VAT number without the 12 digits (SE-R-001)", () => {
      expect(built(FIXTURES["seller-sweden"]).seller.vatId).toBe(
        "SE556036079301",
      );
      const result = buildEInvoice({
        ...FIXTURES["seller-sweden"],
        seller: {
          ...(FIXTURES["seller-sweden"].seller as object),
          vatNumber: "SE5560360793",
        },
      } as EInvoiceSource);
      expect(result).toEqual({ ok: false, issues: ["sellerVatIdInvalid"] });
    });

    it("refuses Greek and Icelandic sellers it cannot serve", () => {
      for (const s of [
        { country: "Grækenland", cvrNumber: null, vatNumber: "EL094014201" },
        { country: "Island", cvrNumber: null, vatNumber: "IS12345" },
        // The schematron reads the country from the VAT prefix first.
        { vatNumber: "EL094014201" },
      ]) {
        const result = withSeller({ ...s, peppolId: "0184:12345674" });
        expect(result.ok).toBe(false);
        if (!result.ok)
          expect(result.issues).toContain("sellerCountryUnsupported");
      }
    });

    it("needs a full address for an Italian seller (IT-R-002)", () => {
      const italian = {
        country: "Italien",
        cvrNumber: null,
        vatNumber: "IT12345678901",
        peppolId: "0211:IT12345678901",
      };
      expect(withSeller({ ...italian, address: null })).toEqual({
        ok: false,
        issues: ["sellerAddressMissing"],
      });
      expect(withSeller(italian).ok).toBe(true);
    });
  });

  it("reports an invalid Peppol ID", () => {
    const result = buildEInvoice(
      withClient(standard, { peppolId: "0184:123" }),
    );
    expect(result).toEqual({ ok: false, issues: ["peppolIdInvalid"] });
  });

  it("reports a GLN with a wrong check digit instead of dropping it", () => {
    const result = buildEInvoice(
      withClient(standard, { gln: "1234567890123" }),
    );
    expect(result).toEqual({ ok: false, issues: ["glnInvalid"] });
  });

  it("treats a 0 % standard rate as zero rated, not standard rated", () => {
    const doc = built(FIXTURES["dk-zero-rate"]);
    expect(doc.vat).toEqual({ category: "Z", rate: 0 });
    expect(doc.totals).toEqual({
      lineTotal: 1500,
      taxAmount: 0,
      payable: 1500,
    });
  });

  it("keeps the four-decimal price a stored line amount needs", () => {
    const doc = built(FIXTURES["dk-precise-price-half-ore"]);
    expect(doc.lines[0]).toMatchObject({
      quantity: 100,
      unitPrice: 10.0049,
      lineAmount: 1000.49,
    });
    for (const format of ["peppol", "oioubl"] as const) {
      const result = renderEInvoice(
        FIXTURES["dk-precise-price-half-ore"],
        format,
      );
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.xml).toContain(
          '<cbc:PriceAmount currencyID="DKK">10.0049<',
        );
      }
    }
  });

  it("rounds half an øre of VAT up, on invoices and credit notes alike", () => {
    // 25 % of 0.18 is 0.045.
    expect(built(FIXTURES["credit-note-half-ore"]).totals).toEqual({
      lineTotal: 0.18,
      taxAmount: 0.05,
      payable: 0.23,
    });
  });
});

describe("renderEInvoice", () => {
  it("needs a Peppol address for the buyer (email is not one)", () => {
    const source = withClient(FIXTURES["export-outside-eu"], {
      peppolId: null,
    });
    expect(renderEInvoice(source, "peppol")).toEqual({
      ok: false,
      issues: ["buyerEndpointMissing"],
    });
  });

  it("carries the client's reference in OIOUBL without other contact details", () => {
    const result = renderEInvoice(
      FIXTURES["dk-public-reference-only"],
      "oioubl",
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.xml).toMatch(/<cac:Contact>\s*<cbc:ID>ATT-42<\/cbc:ID>/);
    }
  });

  it("leaves the buyer contact out when there is nothing to put in it", () => {
    const source = withClient(FIXTURES["dk-public-reference-only"], {
      buyerReference: null,
    });
    const result = renderEInvoice(source, "oioubl");
    expect(result.ok).toBe(true);
    // Only the seller's contact (it has e-mail and phone).
    if (result.ok) expect(result.xml.split("<cac:Contact>")).toHaveLength(2);
  });

  it("escapes text from the invoice", () => {
    const result = renderEInvoice(standard, "oioubl");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.xml).toContain("Møde &lt;statusmøde&gt;");
      expect(result.xml).toContain("kurv &amp; betaling");
      expect(result.xml).toContain("<cbc:CustomizationID>OIOUBL-2.1<");
    }
  });

  it("writes a DK-prefixed 0184 ID once as DK:CVR in OIOUBL", () => {
    const source = withClient(FIXTURES["export-outside-eu"], {
      peppolId: "0184:DK87654321",
    });
    const oioubl = renderEInvoice(source, "oioubl");
    expect(oioubl.ok).toBe(true);
    if (oioubl.ok) {
      expect(oioubl.xml).toContain(">DK87654321<");
      expect(oioubl.xml).not.toContain("DKDK");
    }
    const peppol = renderEInvoice(source, "peppol");
    expect(peppol.ok).toBe(true);
    if (peppol.ok) {
      expect(peppol.xml).toContain(
        '<cbc:EndpointID schemeID="0184">DK87654321<',
      );
    }
  });

  it("names the file after the document type and format", () => {
    expect(eInvoiceFileName("2026-0042", "invoice", "peppol")).toBe(
      "Faktura_2026-0042.peppol.xml",
    );
    expect(eInvoiceFileName("KLADDE/1", "credit_note", "oioubl")).toBe(
      "Kreditnota_KLADDE_1.oioubl.xml",
    );
  });
});

describe("helpers", () => {
  it("resolves free-text countries to ISO codes", () => {
    expect(countryToIso("Danmark")).toBe("DK");
    // Not DD: withdrawn codes are not matched.
    expect(countryToIso("Tyskland")).toBe("DE");
    expect(countryToIso("Deutschland")).toBe("DE");
    expect(countryToIso("sverige")).toBe("SE");
    expect(countryToIso("USA")).toBe("US");
    expect(countryToIso("Narnia")).toBeNull();
    expect(countryToIso("")).toBeNull();
  });

  it("parses Peppol IDs with and without the directory prefix", () => {
    expect(parsePeppolId("0184:12345678")).toEqual({
      scheme: "0184",
      id: "12345678",
    });
    expect(parsePeppolId("iso6523-actorid-upis::0088:5798000000001")).toEqual({
      scheme: "0088",
      id: "5798000000001",
    });
    expect(parsePeppolId("0198:dk12345678")).toEqual({
      scheme: "0198",
      id: "DK12345678",
    });
    // R042 also allows DK + CVR.
    expect(parsePeppolId("0184:dk12345678")).toEqual({
      scheme: "0184",
      id: "DK12345678",
    });
    expect(parsePeppolId("0184:DK1234567")).toBeNull();
    expect(parsePeppolId("12345678")).toBeNull();
    expect(parsePeppolId("0088:123")).toBeNull();
    // An EAS code outside the Peppol code list (BR-CL-25).
    expect(parsePeppolId("9999:12345678")).toBeNull();
    // A GLN with a wrong GS1 check digit (PEPPOL-COMMON-R040).
    expect(parsePeppolId("0088:1234567890123")).toBeNull();
    expect(parsePeppolId("0088:1234567890128")).toEqual({
      scheme: "0088",
      id: "1234567890128",
    });
  });

  it("refuses IDs that fail the schematron's check digits", () => {
    // NO org.nr. (R041): nine digits are not enough, mod 11 must hold.
    expect(parsePeppolId("0192:123456789")).toBeNull();
    expect(parsePeppolId("0192:000000000")).toBeNull();
    expect(parsePeppolId("0192:123456785")).toEqual({
      scheme: "0192",
      id: "123456785",
    });
    // SE org.nr. (R049): Luhn.
    expect(parsePeppolId("0007:1234567890")).toBeNull();
    expect(parsePeppolId("0007:1234567897")).not.toBeNull();
    // BE enterprise number (R043): mod 97.
    expect(parsePeppolId("0208:0123456700")).toBeNull();
    expect(parsePeppolId("0208:0123456749")).not.toBeNull();
    // AU ABN (R050): mod 89 (the ATO's published example).
    expect(parsePeppolId("0151:51824753557")).toBeNull();
    expect(parsePeppolId("0151:51824753556")).not.toBeNull();
  });

  it("dates the invoice on the Copenhagen calendar day", () => {
    expect(copenhagenDate(new Date("2026-11-30T23:30:00Z"))).toBe("2026-12-01");
  });

  it("drops characters XML cannot carry", () => {
    expect(escapeXml('a\u0007b<c>"&')).toBe("ab&lt;c&gt;&quot;&amp;");
  });
});

describe("the XML agrees with the PDF", () => {
  for (const [name, source] of Object.entries(FIXTURES)) {
    it(`${name}: same VAT and total as invoicePdfTotals`, () => {
      const doc = built(source);
      const pdf = invoicePdfTotals({
        invoice: {
          amount: source.invoice.amount,
          lines: source.invoice.lines,
          vatTreatment: source.client.vatTreatment,
        },
        companyProfile: { vatRegistered: source.seller?.vatRegistered ?? null },
        template: { vatRate: source.vatRate ?? null, currency: null },
      });
      // The credit note's PDF figures are negative.
      const sign = source.invoice.kind === "credit_note" ? -1 : 1;
      expect(doc.totals.payable).toBe(sign * pdf.total);
      expect(doc.totals.taxAmount).toBe(sign * pdf.vatAmount);
    });
  }
});
