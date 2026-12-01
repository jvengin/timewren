/**
 * The format-neutral e-invoice (#1359): one model built from an invoice,
 * written as OIOUBL 2.1 (`oioubl.ts`) or Peppol BIS Billing 3.0
 * (`peppol.ts`). The amounts follow the PDF (`invoicePdfTotals`): the lines
 * are the subtotal, VAT is the template rate when the company is VAT
 * registered, and the client's VAT treatment can zero it (reverse charge or
 * export). The XML therefore never disagrees with the PDF the client got.
 *
 * `buildEInvoice` also reports what is missing before a valid document can
 * be written (`issues`); the route refuses to download until they are fixed,
 * so the user never receives XML the receiving side would reject.
 *
 * Client-safe: no DB imports.
 */

import { isDenmark, normalizeVatNumber } from "@/lib/org/region";
import { countryToIso } from "./country";
import {
  isValidGln,
  isValidNorwegianOrgNumber,
  type PeppolId,
  parsePeppolId,
} from "./identifiers";

/** How VAT applies to a client (clients.vat_treatment); null = standard. */
export const VAT_TREATMENTS = ["standard", "reverse_charge", "export"] as const;
export type VatTreatment = (typeof VAT_TREATMENTS)[number];

export function parseVatTreatment(
  value: string | null | undefined,
): VatTreatment {
  return (VAT_TREATMENTS as readonly string[]).includes(value ?? "")
    ? (value as VatTreatment)
    : "standard";
}

export interface EInvoiceSource {
  invoice: {
    /** The invoice's UUID; OIOUBL carries it as the document UUID. */
    id: string;
    invoiceNumber: string;
    kind: string;
    relatedInvoiceNumber?: string | null;
    issueDate: Date | string;
    dueDate?: Date | string | null;
    amount: string;
    notes?: string | null;
    lines: {
      description: string;
      quantity: string;
      unitPrice: string;
      amount: string;
      timeEntryId?: string | null;
    }[];
  };
  client: {
    name: string;
    company?: string | null;
    email?: string | null;
    address?: string | null;
    city?: string | null;
    postalCode?: string | null;
    country?: string | null;
    cvrNumber?: string | null;
    gln?: string | null;
    peppolId?: string | null;
    buyerReference?: string | null;
    /**
     * How VAT applies on this document: the invoice's own frozen
     * invoices.vat_treatment, not the client's current setting.
     */
    vatTreatment?: string | null;
  };
  seller: {
    name: string;
    cvrNumber?: string | null;
    vatNumber?: string | null;
    vatRegistered?: boolean | null;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    postalCode?: string | null;
    city?: string | null;
    country?: string | null;
    bankRegNr?: string | null;
    bankAccountNr?: string | null;
    peppolId?: string | null;
  } | null;
  /** The template's VAT rate in percent (default 25). */
  vatRate?: string | null;
  currency: string;
}

/** The VAT category of the whole document (EN 16931 / UNCL5305 codes). */
export type VatCategory =
  | "S" // standard rated
  | "Z" // zero rated: a 0 % template rate for a VAT registered seller
  | "AE" // reverse charge (EU B2B services)
  | "G" // export outside the EU
  | "O"; // seller not VAT registered

export interface EInvoiceParty {
  name: string;
  countryCode: string;
  street: string | null;
  city: string | null;
  postalCode: string | null;
  /** Danish CVR, 8 digits. */
  cvr: string | null;
  /** VAT identifier with country prefix, e.g. DK12345678, DE123456789. */
  vatId: string | null;
  email: string | null;
  phone: string | null;
  /** Where the party receives Peppol documents, when it has said so. */
  peppolId: PeppolId | null;
}

export interface EInvoiceBuyer extends EInvoiceParty {
  gln: string | null;
  contactName: string | null;
}

export interface EInvoiceLine {
  id: string;
  description: string;
  quantity: number;
  /** UN/ECE rec. 20: HUR (hour) or C62 (unit). */
  unitCode: "HUR" | "C62";
  unitPrice: number;
  lineAmount: number;
}

export interface EInvoice {
  type: "invoice" | "credit_note";
  number: string;
  uuid: string;
  issueDate: string;
  dueDate: string | null;
  currency: string;
  note: string | null;
  buyerReference: string;
  /** The client's own reference was given (not the invoice-number fallback). */
  buyerReferenceGiven: boolean;
  precedingInvoiceNumber: string | null;
  seller: EInvoiceParty;
  buyer: EInvoiceBuyer;
  payment: { regNo: string; accountNo: string } | null;
  vat: { category: VatCategory; rate: number };
  lines: EInvoiceLine[];
  totals: { lineTotal: number; taxAmount: number; payable: number };
}

export type EInvoiceIssue =
  | "sellerMissing"
  | "sellerCvrMissing"
  | "sellerCountryUnknown"
  | "sellerVatIdMissing"
  | "sellerVatIdInvalid"
  | "sellerCountryUnsupported"
  | "sellerAddressMissing"
  | "buyerCountryUnknown"
  | "sellerEndpointMissing"
  | "buyerEndpointMissing"
  | "buyerVatIdMissing"
  | "peppolIdInvalid"
  | "glnInvalid"
  | "creditNoteWithoutOriginal"
  // Set by the download route, not by buildEInvoice.
  | "invoiceIsDraft";

export type EInvoiceResult =
  | { ok: true; invoice: EInvoice }
  | { ok: false; issues: EInvoiceIssue[] };

/**
 * Money rounded to whole øre, half away from zero, so a credit note rounds
 * exactly like the invoice it credits. The PDF totals (`invoicePdfTotals`)
 * round with the same function, so the XML and the PDF never differ.
 *
 * Rounds the decimal value, not the binary one: 906.25 × 0.24 % is exactly
 * 2.175 kr., but the float product is 217.49999999999997 øre. Cutting the
 * øre figure to 15 significant digits first undoes that error (money
 * products here have at most a few decimals), so half an øre always
 * rounds up. Number.EPSILON is far too small for that at these sizes.
 */
export const round2 = (n: number) => {
  const ore = Number((Math.abs(n) * 100).toPrecision(15));
  return (Math.sign(n) * Math.round(ore)) / 100;
};

/** Copenhagen calendar date (YYYY-MM-DD) of a stored timestamp. */
export function copenhagenDate(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Copenhagen",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function clean(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  return v === "" ? null : v;
}

function danishCvr(value: string | null | undefined): string | null {
  const digits = (value ?? "").replace(/\s+/g, "").replace(/^dk/i, "");
  return /^\d{8}$/.test(digits) ? digits : null;
}

/** A VAT number with an ISO country prefix (DK12345678, DE123456789). */
function isVatIdentifier(value: string): boolean {
  if (!/^[A-Z]{2}[0-9A-Z+*]{2,13}$/.test(value)) return false;
  // Greece uses EL, not its ISO code GR, as VAT prefix.
  const prefix = value.slice(0, 2);
  return prefix === "EL" || countryToIso(prefix) !== null;
}

/**
 * The seller's own VAT number in the form the national rules of the pinned
 * Peppol schematron require (fatal), or null when they would reject it:
 * Norway is NO + a valid organisation number + MVA (NO-R-001; MVA is added
 * when left out, it is the same number), Sweden is SE + 12 digits
 * (SE-R-001/002, organisation number + 01). Other countries only need the
 * general form (`isVatIdentifier`). Update together with the schematron pin.
 */
export function nationalSellerVatId(value: string): string | null {
  if (!isVatIdentifier(value)) return null;
  if (value.startsWith("NO")) {
    const m = /^NO(\d{9})(MVA)?$/.exec(value);
    return m && isValidNorwegianOrgNumber(m[1]) ? `NO${m[1]}MVA` : null;
  }
  if (value.startsWith("SE")) return /^SE\d{12}$/.test(value) ? value : null;
  return value;
}

/** GLN / EAN location number: 13 digits with a valid GS1 check digit. */
export function normalizeGln(value: string | null | undefined): string | null {
  const digits = (value ?? "").replace(/\s+/g, "");
  return isValidGln(digits) ? digits : null;
}

/**
 * Quantity and unit price that multiply to the stored line amount. Lines
 * are stored with two decimals each, so 0.33 h x 799.99 can be one øre off
 * the amount; the price then gets more decimals, and as a last resort the
 * line becomes 1 x amount so the receiving side's arithmetic always holds.
 */
function lineFigures(
  quantity: number,
  unitPrice: number,
  amount: number,
): { quantity: number; unitPrice: number } {
  if (quantity === 0) return { quantity: 1, unitPrice: Math.abs(amount) };
  // Price must not be negative (BR-27): a discount line has negative quantity.
  let q = quantity;
  let p = unitPrice;
  if (p < 0) {
    p = -p;
    q = -q;
  }
  if (Math.sign(q * p) !== Math.sign(amount) && amount !== 0) q = -q;
  if (Math.abs(round2(q * p) - amount) < 0.005)
    return { quantity: q, unitPrice: p };
  const derived = Math.round((Math.abs(amount) / Math.abs(q)) * 10000) / 10000;
  if (Math.abs(round2(q * derived) - amount) < 0.005) {
    return { quantity: q, unitPrice: derived };
  }
  return { quantity: amount < 0 ? -1 : 1, unitPrice: Math.abs(amount) };
}

function unitCodeFor(line: EInvoiceSource["invoice"]["lines"][number]) {
  // Time lines and klippekort lines are hours x hourly rate.
  if (line.timeEntryId) return "HUR" as const;
  if (/klippekort|timer\b|hours?\b|stunden|horas/i.test(line.description)) {
    return "HUR" as const;
  }
  return "C62" as const;
}

export function buildEInvoice(source: EInvoiceSource): EInvoiceResult {
  const issues: EInvoiceIssue[] = [];
  const { invoice, client, seller } = source;
  if (!seller) return { ok: false, issues: ["sellerMissing"] };

  const isCreditNote = invoice.kind === "credit_note";
  // Credit notes are stored negative; the UBL CreditNote carries positive
  // amounts (its type already says "credit").
  const sign = isCreditNote ? -1 : 1;

  const sellerCountry =
    countryToIso(seller.country) ?? (clean(seller.country) ? null : "DK");
  if (!sellerCountry) issues.push("sellerCountryUnknown");
  const sellerIsDanish = sellerCountry === "DK";
  const sellerCvr = sellerIsDanish ? danishCvr(seller.cvrNumber) : null;
  if (sellerIsDanish && !sellerCvr) issues.push("sellerCvrMissing");
  const vatRegistered = seller.vatRegistered === true;
  const ownVatNumber = clean(seller.vatNumber)
    ? normalizeVatNumber(seller.vatNumber as string)
    : null;
  let sellerVatId: string | null = null;
  if (vatRegistered) {
    if (ownVatNumber && isVatIdentifier(ownVatNumber)) {
      sellerVatId = nationalSellerVatId(ownVatNumber);
      if (!sellerVatId) issues.push("sellerVatIdInvalid");
    } else if (sellerIsDanish && sellerCvr) {
      // A Danish VAT number is the CVR number (SE = CVR for most companies).
      sellerVatId = `DK${danishCvr(ownVatNumber) ?? sellerCvr}`;
    } else {
      issues.push("sellerVatIdMissing");
    }
  }
  // The schematron takes the seller's country from the VAT prefix first,
  // then the address, so the national rules follow the same order.
  const vatPrefix = sellerVatId?.slice(0, 2);
  const ruleCountry = vatPrefix === "EL" ? "GR" : (vatPrefix ?? sellerCountry);
  // Greek sellers need a myDATA MARK and a six-part invoice number
  // (GR-R-001, GR-R-004); Icelandic sellers a kennitala and a 12-digit
  // Icelandic account (IS-R-002, IS-R-007). Neither is in the company
  // details, so the XML would always be rejected.
  if (
    ruleCountry === "GR" ||
    sellerCountry === "GR" ||
    sellerCountry === "IS"
  ) {
    issues.push("sellerCountryUnsupported");
  }
  // Italian sellers must give street, city and post code (IT-R-002 to 004).
  if (
    ruleCountry === "IT" &&
    !(clean(seller.address) && clean(seller.city) && clean(seller.postalCode))
  ) {
    issues.push("sellerAddressMissing");
  }
  let sellerPeppolId: PeppolId | null = null;
  if (clean(seller.peppolId)) {
    sellerPeppolId = parsePeppolId(seller.peppolId as string);
    if (!sellerPeppolId) issues.push("peppolIdInvalid");
  }

  const buyerCountry =
    countryToIso(client.country) ?? (clean(client.country) ? null : "DK");
  if (!buyerCountry) issues.push("buyerCountryUnknown");
  const buyerIsDanish = buyerCountry === "DK" || isDenmark(client.country);
  const buyerCvr = buyerIsDanish ? danishCvr(client.cvrNumber) : null;
  const treatment = parseVatTreatment(client.vatTreatment);
  const rate = Number.parseFloat(source.vatRate || "25.00");
  let category: VatCategory = "S";
  if (!vatRegistered) category = "O";
  else if (treatment === "reverse_charge") category = "AE";
  else if (treatment === "export") category = "G";
  // A 0 % standard rate is zero rated: "S" needs a rate above 0
  // (BR-S-05 / OIOUBL F-LIB382).
  else if (rate === 0) category = "Z";

  // A VAT identifier starts with its country code (BR-CO-09); a US EIN or
  // similar tax number is not one and stays off the invoice. Category O
  // carries no VAT identifiers at all (BR-O-02).
  const rawTaxId = clean(client.cvrNumber);
  const prefixedTaxId =
    rawTaxId && isVatIdentifier(normalizeVatNumber(rawTaxId))
      ? normalizeVatNumber(rawTaxId)
      : null;
  const buyerVatId =
    category === "O" ? null : buyerCvr ? `DK${buyerCvr}` : prefixedTaxId;
  const gln = normalizeGln(client.gln);
  if (clean(client.gln) && !gln) issues.push("glnInvalid");
  let peppolId: PeppolId | null = null;
  if (clean(client.peppolId)) {
    peppolId = parsePeppolId(client.peppolId as string);
    if (!peppolId) issues.push("peppolIdInvalid");
  }
  // Reverse charge needs both VAT numbers on the invoice (BR-AE-02/03).
  if (category === "AE" && !buyerVatId) issues.push("buyerVatIdMissing");

  if (isCreditNote && !clean(invoice.relatedInvoiceNumber)) {
    issues.push("creditNoteWithoutOriginal");
  }
  if (issues.length > 0) return { ok: false, issues };

  const sourceLines =
    invoice.lines.length > 0
      ? invoice.lines
      : [
          {
            description: clean(invoice.notes) ?? invoice.invoiceNumber,
            quantity: "1",
            unitPrice: invoice.amount,
            amount: invoice.amount,
          },
        ];
  const lines: EInvoiceLine[] = sourceLines.map((line, i) => {
    const amount = round2(sign * Number.parseFloat(line.amount));
    const figures = lineFigures(
      Number.parseFloat(line.quantity),
      sign * Number.parseFloat(line.unitPrice),
      amount,
    );
    return {
      id: String(i + 1),
      description: clean(line.description) ?? invoice.invoiceNumber,
      quantity: figures.quantity,
      unitCode: unitCodeFor(line),
      unitPrice: figures.unitPrice,
      lineAmount: amount,
    };
  });

  const lineTotal = round2(lines.reduce((sum, l) => sum + l.lineAmount, 0));
  const effectiveRate = category === "S" ? rate : 0;
  const taxAmount = round2((lineTotal * effectiveRate) / 100);

  const regNo = clean(seller.bankRegNr)?.replace(/\s+/g, "") ?? null;
  const accountNo = clean(seller.bankAccountNr)?.replace(/[\s-]+/g, "") ?? null;

  const buyerName = clean(client.company) ?? client.name;
  return {
    ok: true,
    invoice: {
      type: isCreditNote ? "credit_note" : "invoice",
      number: invoice.invoiceNumber,
      uuid: invoice.id,
      issueDate: copenhagenDate(invoice.issueDate),
      dueDate: invoice.dueDate ? copenhagenDate(invoice.dueDate) : null,
      currency: source.currency,
      note: clean(invoice.notes),
      // Danish public buyers route on the reference; without one the
      // invoice number satisfies the rule that a reference exists (R003).
      buyerReference: clean(client.buyerReference) ?? invoice.invoiceNumber,
      buyerReferenceGiven: clean(client.buyerReference) !== null,
      precedingInvoiceNumber: clean(invoice.relatedInvoiceNumber),
      seller: {
        name: seller.name,
        countryCode: sellerCountry as string,
        street: clean(seller.address),
        city: clean(seller.city),
        postalCode: clean(seller.postalCode),
        cvr: sellerCvr,
        vatId: sellerVatId,
        email: clean(seller.email),
        phone: clean(seller.phone),
        peppolId: sellerPeppolId,
      },
      buyer: {
        name: buyerName,
        countryCode: buyerCountry as string,
        street: clean(client.address),
        city: clean(client.city),
        postalCode: clean(client.postalCode),
        cvr: buyerCvr,
        vatId: buyerVatId,
        email: clean(client.email),
        phone: null,
        gln,
        peppolId,
        contactName: clean(client.company) ? clean(client.name) : null,
      },
      payment: regNo && accountNo ? { regNo, accountNo } : null,
      vat: { category, rate: effectiveRate },
      lines,
      totals: { lineTotal, taxAmount, payable: round2(lineTotal + taxAmount) },
    },
  };
}
