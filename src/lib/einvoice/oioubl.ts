/**
 * OIOUBL 2.1 (the Danish profile of UBL 2.1) for an e-invoice model
 * (#1359). Shape and code lists follow the official examples and the
 * OIOUBL schematron from Erhvervsstyrelsen (validated in
 * `schematron.test.ts`). OIOUBL differs from Peppol BIS in the details:
 * identifiers carry "DK:CVR"/"GLN" schemes, the tax scheme is "63 Moms",
 * VAT categories are words (StandardRated, ReverseCharge, ZeroRated), every
 * line has its own TaxTotal, and LegalMonetaryTotal/TaxExclusiveAmount is
 * the VAT amount.
 *
 * Client-safe: no DB imports.
 */

import {
  type EInvoice,
  type EInvoiceIssue,
  type EInvoiceParty,
  round2,
} from "./model";
import { decimal, money, truncate } from "./peppol";
import { el, serializeXml, text, type XmlElement } from "./xml";

const NS_INVOICE = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2";
const NS_CREDIT = "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2";
const NS_CAC =
  "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2";
const NS_CBC =
  "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2";

/** Billing-only profile (no order): NES profile 5. */
export const OIOUBL_PROFILE_ID = "urn:www.nesubl.eu:profiles:profile5:ver2.0";

const TAX_CATEGORY = {
  S: "StandardRated",
  Z: "ZeroRated",
  AE: "ReverseCharge",
  G: "ZeroRated",
  O: "ZeroRated",
} as const;

function amount(name: string, value: number, currency: string) {
  return el(name, { currencyID: currency }, money(value));
}

function taxScheme() {
  return el(
    "cac:TaxScheme",
    null,
    el(
      "cbc:ID",
      { schemeAgencyID: "320", schemeID: "urn:oioubl:id:taxschemeid-1.1" },
      "63",
    ),
    el("cbc:Name", null, "Moms"),
  );
}

function taxCategory(doc: EInvoice) {
  return el(
    "cac:TaxCategory",
    null,
    el(
      "cbc:ID",
      { schemeAgencyID: "320", schemeID: "urn:oioubl:id:taxcategoryid-1.1" },
      TAX_CATEGORY[doc.vat.category],
    ),
    el("cbc:Percent", null, decimal(doc.vat.rate)),
    taxScheme(),
  );
}

function taxTotal(doc: EInvoice, taxable: number, tax: number) {
  const c = doc.currency;
  return el(
    "cac:TaxTotal",
    null,
    amount("cbc:TaxAmount", tax, c),
    el(
      "cac:TaxSubtotal",
      null,
      amount("cbc:TaxableAmount", taxable, c),
      amount("cbc:TaxAmount", tax, c),
      taxCategory(doc),
    ),
  );
}

function address(party: EInvoiceParty) {
  return el(
    "cac:PostalAddress",
    null,
    el(
      "cbc:AddressFormatCode",
      {
        listAgencyID: "320",
        listID: "urn:oioubl:codelist:addressformatcode-1.1",
      },
      "StructuredLax",
    ),
    text("cbc:StreetName", party.street),
    text("cbc:CityName", party.city),
    text("cbc:PostalZone", party.postalCode),
    el(
      "cac:Country",
      null,
      el("cbc:IdentificationCode", null, party.countryCode),
    ),
  );
}

/** Countries with their own "XX:VAT" scheme in the OIOUBL code list (F-LIB179). */
const VAT_SCHEMES = new Set(
  (
    "AD AL AT BA BE BG CH CY CZ DE EE ES FI GB GR HR HU IE IT LI LT LU LV MC " +
    "ME MK MT NL NO PL PT RO RS SE SI SK SM TR VA"
  ).split(" "),
);

/** Peppol EAS codes with an OIOUBL equivalent. */
const FROM_PEPPOL: Record<string, string> = {
  "0088": "GLN",
  "0060": "DUNS",
  "0096": "DK:P",
  "0184": "DK:CVR",
  "0198": "DK:SE",
  "0007": "SE:ORGNR",
  "0192": "NO:ORGNR",
  "0037": "FI:OVT",
  "0009": "FR:SIRET",
};

interface OioId {
  attrs: Record<string, string>;
  value: string;
}

function vatScheme(vatId: string): OioId {
  const prefix = vatId.slice(0, 2) === "EL" ? "GR" : vatId.slice(0, 2);
  if (prefix === "DK") return { attrs: { schemeID: "DK:SE" }, value: vatId };
  return {
    attrs: { schemeID: VAT_SCHEMES.has(prefix) ? `${prefix}:VAT` : "EU:VAT" },
    value: vatId,
  };
}

/**
 * The party's OIOUBL identifier: GLN, DK:CVR ("DK" + CVR), a Peppol ID with
 * an OIOUBL scheme, or the VAT number. null when none of them is known.
 */
export function oioublIdentifier(
  p: EInvoiceParty & { gln?: string | null },
): OioId | null {
  if (p.gln)
    return { attrs: { schemeAgencyID: "9", schemeID: "GLN" }, value: p.gln };
  if (p.cvr) return { attrs: { schemeID: "DK:CVR" }, value: `DK${p.cvr}` };
  const scheme = p.peppolId ? FROM_PEPPOL[p.peppolId.scheme] : undefined;
  if (p.peppolId && scheme) {
    // A 0184 ID is 12345678 or DK12345678; DK:CVR is always DK + CVR.
    const value =
      scheme === "DK:CVR"
        ? `DK${p.peppolId.id.replace(/^DK/, "")}`
        : p.peppolId.id;
    return scheme === "GLN"
      ? { attrs: { schemeAgencyID: "9", schemeID: "GLN" }, value }
      : { attrs: { schemeID: scheme }, value };
  }
  if (p.vatId) return vatScheme(p.vatId);
  return null;
}

/** What blocks an OIOUBL document beyond the model's own checks. */
export function oioublIssues(doc: EInvoice): EInvoiceIssue[] {
  const issues: EInvoiceIssue[] = [];
  if (!oioublIdentifier(doc.seller)) issues.push("sellerEndpointMissing");
  if (!oioublIdentifier(doc.buyer)) issues.push("buyerEndpointMissing");
  return issues;
}

function identifier(doc: EInvoice, who: "seller" | "buyer"): OioId {
  const id = oioublIdentifier(who === "seller" ? doc.seller : doc.buyer);
  if (!id)
    throw new Error(`OIOUBL ${who} has no identifier (check oioublIssues)`);
  return id;
}

function party(doc: EInvoice, who: "seller" | "buyer"): XmlElement {
  const p = who === "seller" ? doc.seller : doc.buyer;
  const id = identifier(doc, who);
  const contactName = who === "buyer" ? doc.buyer.contactName : null;
  return el(
    "cac:Party",
    null,
    el("cbc:EndpointID", id.attrs, id.value),
    el("cac:PartyIdentification", null, el("cbc:ID", id.attrs, id.value)),
    el("cac:PartyName", null, el("cbc:Name", null, p.name)),
    address(p),
    p.vatId &&
      el(
        "cac:PartyTaxScheme",
        null,
        // PartyTaxScheme allows only DK:SE or ZZZ (F-LIB195).
        el(
          "cbc:CompanyID",
          { schemeID: p.vatId.startsWith("DK") ? "DK:SE" : "ZZZ" },
          p.vatId,
        ),
        taxScheme(),
      ),
    el(
      "cac:PartyLegalEntity",
      null,
      el("cbc:RegistrationName", null, p.name),
      p.cvr
        ? el("cbc:CompanyID", { schemeID: "DK:CVR" }, `DK${p.cvr}`)
        : // PartyLegalEntity allows only DK:CVR, DK:CPR or ZZZ (F-LIB189).
          el("cbc:CompanyID", { schemeID: "ZZZ" }, p.vatId ?? id.value),
    ),
    // The contact also carries the client's own reference, so a reference
    // without contact details still reaches the buyer.
    (contactName ||
      p.email ||
      p.phone ||
      (who === "buyer" && doc.buyerReferenceGiven)) &&
      el(
        "cac:Contact",
        null,
        // The buyer's reference (ATT) routes the invoice at public buyers.
        who === "buyer" && el("cbc:ID", null, doc.buyerReference),
        text("cbc:Name", contactName),
        text("cbc:Telephone", p.phone),
        text("cbc:ElectronicMail", p.email),
      ),
  );
}

function paymentMeans(doc: EInvoice): XmlElement | null {
  if (doc.type === "credit_note") return null;
  if (!doc.payment) {
    return el(
      "cac:PaymentMeans",
      null,
      el("cbc:ID", null, "1"),
      el("cbc:PaymentMeansCode", null, "1"),
      text("cbc:PaymentDueDate", doc.dueDate),
    );
  }
  return el(
    "cac:PaymentMeans",
    null,
    el("cbc:ID", null, "1"),
    el("cbc:PaymentMeansCode", null, "42"),
    text("cbc:PaymentDueDate", doc.dueDate),
    el(
      "cbc:PaymentChannelCode",
      {
        listAgencyID: "320",
        listID: "urn:oioubl:codelist:paymentchannelcode-1.1",
      },
      "DK:BANK",
    ),
    el(
      "cac:PayeeFinancialAccount",
      null,
      el("cbc:ID", null, doc.payment.accountNo),
      el("cbc:PaymentNote", null, doc.number),
      el(
        "cac:FinancialInstitutionBranch",
        null,
        el("cbc:ID", null, doc.payment.regNo),
      ),
    ),
  );
}

function line(doc: EInvoice, l: EInvoice["lines"][number]): XmlElement {
  const credit = doc.type === "credit_note";
  const lineTax = round2((l.lineAmount * doc.vat.rate) / 100);
  return el(
    credit ? "cac:CreditNoteLine" : "cac:InvoiceLine",
    null,
    el("cbc:ID", null, l.id),
    el(
      credit ? "cbc:CreditedQuantity" : "cbc:InvoicedQuantity",
      { unitCode: l.unitCode },
      decimal(l.quantity),
    ),
    amount("cbc:LineExtensionAmount", l.lineAmount, doc.currency),
    taxTotal(doc, l.lineAmount, lineTax),
    el(
      "cac:Item",
      null,
      el("cbc:Description", null, truncate(l.description, 300)),
      el("cbc:Name", null, truncate(l.description, 40)),
      el(
        "cac:SellersItemIdentification",
        null,
        el("cbc:ID", null, l.unitCode === "HUR" ? "TIME" : "ITEM"),
      ),
    ),
    el(
      "cac:Price",
      null,
      // Up to four decimals: the price can be derived from the stored
      // line amount (model lineFigures) and must multiply back to it.
      el("cbc:PriceAmount", { currencyID: doc.currency }, decimal(l.unitPrice)),
      el("cbc:BaseQuantity", { unitCode: l.unitCode }, "1"),
    ),
  );
}

export function oioublXml(doc: EInvoice): string {
  const credit = doc.type === "credit_note";
  const c = doc.currency;
  const root = el(
    credit ? "CreditNote" : "Invoice",
    {
      xmlns: credit ? NS_CREDIT : NS_INVOICE,
      "xmlns:cac": NS_CAC,
      "xmlns:cbc": NS_CBC,
    },
    el("cbc:UBLVersionID", null, "2.1"),
    el("cbc:CustomizationID", null, "OIOUBL-2.1"),
    el(
      "cbc:ProfileID",
      { schemeAgencyID: "320", schemeID: "urn:oioubl:id:profileid-1.2" },
      OIOUBL_PROFILE_ID,
    ),
    el("cbc:ID", null, doc.number),
    el("cbc:CopyIndicator", null, "false"),
    el("cbc:UUID", null, doc.uuid),
    el("cbc:IssueDate", null, doc.issueDate),
    !credit &&
      el(
        "cbc:InvoiceTypeCode",
        {
          listAgencyID: "320",
          listID: "urn:oioubl:codelist:invoicetypecode-1.1",
        },
        "380",
      ),
    text("cbc:Note", doc.note),
    el("cbc:DocumentCurrencyCode", null, c),
    credit &&
      el(
        "cac:DiscrepancyResponse",
        null,
        el("cbc:ReferenceID", null, "1"),
        el("cbc:Description", null, doc.note ?? doc.number),
      ),
    doc.precedingInvoiceNumber &&
      el(
        "cac:BillingReference",
        null,
        el(
          "cac:InvoiceDocumentReference",
          null,
          el("cbc:ID", null, doc.precedingInvoiceNumber),
        ),
      ),
    el("cac:AccountingSupplierParty", null, party(doc, "seller")),
    el("cac:AccountingCustomerParty", null, party(doc, "buyer")),
    paymentMeans(doc),
    taxTotal(doc, doc.totals.lineTotal, doc.totals.taxAmount),
    el(
      "cac:LegalMonetaryTotal",
      null,
      amount("cbc:LineExtensionAmount", doc.totals.lineTotal, c),
      // OIOUBL: TaxExclusiveAmount is the VAT amount (see the examples).
      amount("cbc:TaxExclusiveAmount", doc.totals.taxAmount, c),
      amount("cbc:TaxInclusiveAmount", doc.totals.payable, c),
      amount("cbc:PayableAmount", doc.totals.payable, c),
    ),
    ...doc.lines.map((l) => line(doc, l)),
  );
  return serializeXml(root);
}
