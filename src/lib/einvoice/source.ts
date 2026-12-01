/**
 * The e-invoice source for a stored invoice (#1359), built from the same
 * data as the PDF (`buildInvoicePdfProps`), so the XML carries exactly the
 * sender, client, lines, VAT rate and currency the client sees on paper.
 * Bank details follow the PDF's priority: template first, then the
 * company profile.
 */

import type { InvoicePdfData } from "@/lib/invoice-pdf";
import { invoicePdfTotals } from "@/lib/invoices/pdf-totals";
import type { EInvoiceSource } from "./model";

export function eInvoiceSourceFromPdfData(
  data: InvoicePdfData,
): EInvoiceSource {
  const { invoice, client, companyProfile, pdfProps } = data;
  const template = pdfProps.template;
  const { currency } = invoicePdfTotals(pdfProps);
  const lines = invoice.lines
    ? [...invoice.lines].sort((a, b) => a.sortOrder - b.sortOrder)
    : [];
  return {
    currency,
    vatRate: template?.vatRate ?? null,
    invoice: {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      kind: invoice.kind,
      relatedInvoiceNumber: pdfProps.invoice.relatedInvoiceNumber,
      issueDate: invoice.issueDate,
      dueDate: invoice.dueDate,
      amount: invoice.amount,
      notes: invoice.notes,
      lines: lines.map((line) => ({
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        amount: line.amount,
        timeEntryId: line.timeEntryId,
      })),
    },
    client: {
      name: client.name,
      company: client.company,
      email: client.email,
      address: client.address,
      city: client.city,
      postalCode: client.postalCode,
      country: client.country,
      cvrNumber: client.cvrNumber,
      gln: client.gln,
      peppolId: client.peppolId,
      buyerReference: client.buyerReference,
      // The invoice's own treatment (frozen at issue), as on the PDF.
      vatTreatment: invoice.vatTreatment,
    },
    seller: companyProfile
      ? {
          name: companyProfile.name,
          cvrNumber: companyProfile.cvrNumber,
          vatNumber: companyProfile.vatNumber,
          vatRegistered: companyProfile.vatRegistered,
          email: companyProfile.email,
          phone: companyProfile.phone,
          address: companyProfile.address,
          postalCode: companyProfile.postalCode,
          city: companyProfile.city,
          country: companyProfile.country,
          bankRegNr: template?.bankRegNumber || companyProfile.bankRegNr,
          bankAccountNr: template?.bankAccount || companyProfile.bankAccountNr,
          peppolId: companyProfile.peppolId,
        }
      : null,
  };
}
