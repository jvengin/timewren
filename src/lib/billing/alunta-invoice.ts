import type { AluntaInvoice } from "@/lib/alunta";

/**
 * The invoice number as text. Alunta sends it as `number` (a number); the
 * older `invoice_number` field is kept as a fallback.
 */
export function aluntaInvoiceNumber(inv: AluntaInvoice): string | null {
  const n = inv.number ?? inv.document_number ?? inv.invoice_number ?? null;
  return n === null || n === "" ? null : String(n);
}

/** A row in the subscription page's payment history. */
export function toInvoiceHistoryItem(inv: AluntaInvoice) {
  return {
    id: inv.uuid,
    number: aluntaInvoiceNumber(inv),
    status: inv.status,
    total: inv.total,
    currency: inv.currency,
    createdAt: inv.created_at ?? inv.date ?? null,
    periodStart: inv.date_from ?? null,
    periodEnd: inv.date_to ?? null,
    // Alunta no longer sends a public PDF link. The PDF is fetched through
    // subscription.getInvoicePdf, which checks that the invoice is the
    // account's own.
    hasPdf: inv.status !== "draft" && inv.status !== "void",
  };
}

/** True only when the invoice belongs to the given Alunta customer. */
export function isOwnAluntaInvoice(
  inv: AluntaInvoice,
  customerId: string | null | undefined,
): boolean {
  return Boolean(customerId) && inv.customer?.uuid === customerId;
}
