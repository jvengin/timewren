/**
 * Fakturaens beløb, som PDF'en viser dem: subtotal (linjernes sum, ellers
 * fakturaens beløb), moms efter skabelonens sats, når virksomheden er
 * momsregistreret, og total. Begge PDF-motorer (InvoicePDF og
 * InvoiceDocument), afsendelsens forhåndsvisning og device-API'ets
 * `extension.invoices.totals` regner herfra, så de aldrig kan vise
 * forskellige tal.
 *
 * Fakturaens momsbehandling (invoices.vat_treatment, #1359; kopieret fra
 * kunden, så en udstedt faktura aldrig ændrer beløb) kan fjerne momsen:
 * omvendt betalingspligt (EU-virksomhed) og eksport uden for EU giver
 * 0 % og en påtegning (`vatNote`). E-fakturaen (src/lib/einvoice)
 * følger samme regel, så XML og PDF altid viser samme beløb.
 */
import { parseVatTreatment, round2 } from "@/lib/einvoice/model";

export interface InvoicePdfTotalsInput {
  invoice: {
    amount: string;
    lines?: { amount: string }[] | null;
    vatTreatment?: string | null;
  };
  companyProfile?: { vatRegistered: boolean | null } | null;
  template?: { vatRate: string | null; currency: string | null } | null;
  /** Kontoens valuta (demo-konti); vinder over skabelonens. */
  currency?: string;
}

export interface InvoicePdfTotals {
  currency: string;
  vatRate: number;
  showVat: boolean;
  subtotal: number;
  vatAmount: number;
  total: number;
  /** Påtegning ved 0 % moms; udeladt ved almindelig moms. */
  vatNote?: "reverseCharge" | "export";
}

export function invoicePdfTotals({
  invoice,
  companyProfile,
  template,
  currency: accountCurrency,
}: InvoicePdfTotalsInput): InvoicePdfTotals {
  const currency = accountCurrency || template?.currency || "DKK";
  const showVat = companyProfile?.vatRegistered === true;
  const treatment = showVat
    ? parseVatTreatment(invoice.vatTreatment)
    : "standard";
  const vatRate =
    treatment === "standard"
      ? Number.parseFloat(template?.vatRate || "25.00")
      : 0;
  const lines = invoice.lines ?? [];
  // Rounded to øre with the e-invoice's round2, so the PDF, the send
  // review and the XML always show the same amounts.
  const subtotal = round2(
    lines.length > 0
      ? lines.reduce((sum, line) => sum + Number.parseFloat(line.amount), 0)
      : Number.parseFloat(invoice.amount),
  );
  const vatAmount = showVat ? round2((subtotal * vatRate) / 100) : 0;
  return {
    currency,
    vatRate,
    showVat,
    subtotal,
    vatAmount,
    total: round2(subtotal + vatAmount),
    ...(treatment === "reverse_charge"
      ? { vatNote: "reverseCharge" as const }
      : treatment === "export"
        ? { vatNote: "export" as const }
        : {}),
  };
}
