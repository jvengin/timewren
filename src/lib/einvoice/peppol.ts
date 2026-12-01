/**
 * Peppol BIS Billing 3.0 (UBL 2.1, EN 16931) for an e-invoice model
 * (#1359). Element order follows the UBL 2.1 XSD; the rules the output must
 * meet are the CEN EN16931 and PEPPOL-EN16931 schematrons, including the
 * Danish DK-R rules (validated in `schematron.test.ts`).
 *
 * Client-safe: no DB imports.
 */

import type { PeppolId } from "./identifiers";
import type {
  EInvoice,
  EInvoiceBuyer,
  EInvoiceIssue,
  EInvoiceParty,
  VatCategory,
} from "./model";
import { el, serializeXml, text, type XmlElement } from "./xml";

const NS_INVOICE = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2";
const NS_CREDIT = "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2";
const NS_CAC =
  "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2";
const NS_CBC =
  "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2";

export const PEPPOL_CUSTOMIZATION_ID =
  "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0";
export const PEPPOL_PROFILE_ID = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

export const money = (n: number) => n.toFixed(2);

/** Up to four decimals, without trailing zeros beyond two. */
export function decimal(n: number): string {
  const fixed = n.toFixed(4);
  return fixed.replace(/(\.\d\d\d*?)0+$/, "$1");
}

/** VATEX exemption reasons (CEF code list) for the zero categories. */
const EXEMPTION: Partial<Record<VatCategory, { code: string; text: string }>> =
  {
    AE: { code: "VATEX-EU-AE", text: "Reverse charge" },
    G: { code: "VATEX-EU-G", text: "Export outside the EU" },
    O: { code: "VATEX-EU-O", text: "Not subject to VAT" },
  };

function amount(name: string, value: number, currency: string) {
  return el(name, { currencyID: currency }, money(value));
}

function taxScheme() {
  return el("cac:TaxScheme", null, el("cbc:ID", null, "VAT"));
}

function address(party: EInvoiceParty) {
  return el(
    "cac:PostalAddress",
    null,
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

function sellerParty(doc: EInvoice): XmlElement {
  const s = doc.seller;
  const ep = sellerEndpoint(s);
  const endpoint = ep && el("cbc:EndpointID", { schemeID: ep.scheme }, ep.id);
  return el(
    "cac:AccountingSupplierParty",
    null,
    el(
      "cac:Party",
      null,
      endpoint,
      el("cac:PartyName", null, el("cbc:Name", null, s.name)),
      address(s),
      s.vatId &&
        el(
          "cac:PartyTaxScheme",
          null,
          el("cbc:CompanyID", null, s.vatId),
          taxScheme(),
        ),
      el(
        "cac:PartyLegalEntity",
        null,
        el("cbc:RegistrationName", null, s.name),
        s.cvr && el("cbc:CompanyID", { schemeID: "0184" }, s.cvr),
      ),
      (s.email || s.phone) &&
        el(
          "cac:Contact",
          null,
          text("cbc:Telephone", s.phone),
          text("cbc:ElectronicMail", s.email),
        ),
    ),
  );
}

/** The seller's Peppol address: its own Peppol ID, else the CVR (0184). */
export function sellerEndpoint(s: EInvoiceParty): PeppolId | null {
  if (s.peppolId) return s.peppolId;
  if (s.cvr) return { scheme: "0184", id: s.cvr };
  return null;
}

/**
 * Where the buyer receives Peppol documents, most specific first. Email is
 * not a Peppol address scheme (PEPPOL-EN16931-CL008), so a buyer with
 * neither Peppol ID, GLN nor CVR cannot get a Peppol invoice.
 */
export function buyerEndpoint(b: EInvoiceBuyer): PeppolId | null {
  if (b.peppolId) return b.peppolId;
  if (b.gln) return { scheme: "0088", id: b.gln };
  if (b.cvr) return { scheme: "0184", id: b.cvr };
  return null;
}

/** What blocks a Peppol document beyond the model's own checks. */
export function peppolIssues(doc: EInvoice): EInvoiceIssue[] {
  const issues: EInvoiceIssue[] = [];
  if (!sellerEndpoint(doc.seller)) issues.push("sellerEndpointMissing");
  if (!buyerEndpoint(doc.buyer)) issues.push("buyerEndpointMissing");
  return issues;
}

function buyerParty(doc: EInvoice): XmlElement {
  const b = doc.buyer;
  const endpoint = buyerEndpoint(b);
  return el(
    "cac:AccountingCustomerParty",
    null,
    el(
      "cac:Party",
      null,
      endpoint &&
        el("cbc:EndpointID", { schemeID: endpoint.scheme }, endpoint.id),
      b.gln &&
        el(
          "cac:PartyIdentification",
          null,
          el("cbc:ID", { schemeID: "0088" }, b.gln),
        ),
      el("cac:PartyName", null, el("cbc:Name", null, b.name)),
      address(b),
      b.vatId &&
        el(
          "cac:PartyTaxScheme",
          null,
          el("cbc:CompanyID", null, b.vatId),
          taxScheme(),
        ),
      el(
        "cac:PartyLegalEntity",
        null,
        el("cbc:RegistrationName", null, b.name),
        b.cvr && el("cbc:CompanyID", { schemeID: "0184" }, b.cvr),
      ),
      (b.contactName || b.email) &&
        el(
          "cac:Contact",
          null,
          text("cbc:Name", b.contactName),
          text("cbc:ElectronicMail", b.email),
        ),
    ),
  );
}

function paymentMeans(doc: EInvoice): XmlElement {
  // 42 = payment to bank account (Danish reg. no. + account no., DK-R-006);
  // without bank details 1 = "not defined", which DK-R-005 allows.
  if (!doc.payment) {
    return el(
      "cac:PaymentMeans",
      null,
      el("cbc:PaymentMeansCode", null, "1"),
      el("cbc:PaymentID", null, doc.number),
    );
  }
  return el(
    "cac:PaymentMeans",
    null,
    el("cbc:PaymentMeansCode", null, "42"),
    el("cbc:PaymentID", null, doc.number),
    el(
      "cac:PayeeFinancialAccount",
      null,
      el("cbc:ID", null, doc.payment.accountNo),
      el(
        "cac:FinancialInstitutionBranch",
        null,
        el("cbc:ID", null, doc.payment.regNo),
      ),
    ),
  );
}

function taxCategory(doc: EInvoice, name: string, withReason: boolean) {
  const { category, rate } = doc.vat;
  const exemption = EXEMPTION[category];
  return el(
    name,
    null,
    el("cbc:ID", null, category),
    // Category O carries no rate (BR-O-05 / BR-O-14).
    category !== "O" && el("cbc:Percent", null, decimal(rate)),
    withReason &&
      exemption &&
      el("cbc:TaxExemptionReasonCode", null, exemption.code),
    withReason &&
      exemption &&
      el("cbc:TaxExemptionReason", null, exemption.text),
    taxScheme(),
  );
}

function line(doc: EInvoice, l: EInvoice["lines"][number]): XmlElement {
  const credit = doc.type === "credit_note";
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
    el(
      "cac:Item",
      null,
      l.description.length > 100 && el("cbc:Description", null, l.description),
      el("cbc:Name", null, truncate(l.description, 100)),
      taxCategory(doc, "cac:ClassifiedTaxCategory", false),
    ),
    // Up to four decimals (model lineFigures), so quantity x price equals
    // the line amount (PEPPOL-EN16931-R120).
    el(
      "cac:Price",
      null,
      el("cbc:PriceAmount", { currencyID: doc.currency }, decimal(l.unitPrice)),
    ),
  );
}

export function truncate(value: string, max: number): string {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

export function peppolXml(doc: EInvoice): string {
  const credit = doc.type === "credit_note";
  const c = doc.currency;
  const root = el(
    credit ? "CreditNote" : "Invoice",
    {
      xmlns: credit ? NS_CREDIT : NS_INVOICE,
      "xmlns:cac": NS_CAC,
      "xmlns:cbc": NS_CBC,
    },
    el("cbc:CustomizationID", null, PEPPOL_CUSTOMIZATION_ID),
    el("cbc:ProfileID", null, PEPPOL_PROFILE_ID),
    el("cbc:ID", null, doc.number),
    el("cbc:IssueDate", null, doc.issueDate),
    !credit && text("cbc:DueDate", doc.dueDate),
    el(
      credit ? "cbc:CreditNoteTypeCode" : "cbc:InvoiceTypeCode",
      null,
      credit ? "381" : "380",
    ),
    text("cbc:Note", doc.note),
    el("cbc:DocumentCurrencyCode", null, c),
    el("cbc:BuyerReference", null, doc.buyerReference),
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
    sellerParty(doc),
    buyerParty(doc),
    paymentMeans(doc),
    el(
      "cac:TaxTotal",
      null,
      amount("cbc:TaxAmount", doc.totals.taxAmount, c),
      el(
        "cac:TaxSubtotal",
        null,
        amount("cbc:TaxableAmount", doc.totals.lineTotal, c),
        amount("cbc:TaxAmount", doc.totals.taxAmount, c),
        taxCategory(doc, "cac:TaxCategory", true),
      ),
    ),
    el(
      "cac:LegalMonetaryTotal",
      null,
      amount("cbc:LineExtensionAmount", doc.totals.lineTotal, c),
      amount("cbc:TaxExclusiveAmount", doc.totals.lineTotal, c),
      amount("cbc:TaxInclusiveAmount", doc.totals.payable, c),
      amount("cbc:PayableAmount", doc.totals.payable, c),
    ),
    ...doc.lines.map((l) => line(doc, l)),
  );
  return serializeXml(root);
}
