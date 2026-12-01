import { type NextRequest, NextResponse } from "next/server";
import {
  requireInvoiceRouteAccess,
  routeCanAccessClient,
} from "@/lib/auth/route-guards";
import {
  eInvoiceFileName,
  isEInvoiceFormat,
  renderEInvoice,
} from "@/lib/einvoice/render";
import { eInvoiceSourceFromPdfData } from "@/lib/einvoice/source";
import { buildInvoicePdfProps } from "@/lib/invoice-pdf";

const ISSUED_STATUSES = new Set(["sent", "paid", "overdue"]);

/**
 * Download an invoice as e-invoice XML (#1359):
 * `?format=peppol` (Peppol BIS Billing 3.0, default) or `?format=oioubl`
 * (OIOUBL 2.1). Same access and data as the PDF route. Nothing is sent
 * anywhere: the user downloads the file and passes it on (or imports it
 * into an access point) themselves.
 *
 * 422 with `{ issues }` when the invoice cannot become a valid document yet
 * (a draft, missing CVR, no Peppol address, ...); the UI explains each one.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const access = await requireInvoiceRouteAccess({
      headers: request.headers,
      moduleKey: "invoices",
      featureModule: "invoicing",
      required: "read",
    });
    if (!access.ok) {
      return new NextResponse(access.error, { status: access.status });
    }
    const { userId, orgId } = access;
    const format = request.nextUrl.searchParams.get("format") ?? "peppol";
    if (!isEInvoiceFormat(format)) {
      return NextResponse.json({ error: "Unknown format" }, { status: 400 });
    }

    const { id } = await params;
    const data = await buildInvoicePdfProps({ invoiceId: id, userId, orgId });
    // A deleted draft keeps its row (and placeholder number) but is gone.
    if (!data || data.invoice.status === "deleted") {
      return new NextResponse("Invoice not found", { status: 404 });
    }
    // Per-member client access, as invoices.getById.
    if (
      !(await routeCanAccessClient({
        userId,
        orgId,
        clientId: data.invoice.clientId,
      }))
    ) {
      return new NextResponse("Forbidden", { status: 403 });
    }
    // A draft has a placeholder number and can still change; an e-invoice
    // is a legal document, so only issued invoices get one (an allowlist,
    // so a future status is refused until someone decides otherwise).
    if (!ISSUED_STATUSES.has(data.invoice.status ?? "")) {
      return NextResponse.json({ issues: ["invoiceIsDraft"] }, { status: 422 });
    }

    const result = renderEInvoice(eInvoiceSourceFromPdfData(data), format);
    if (!result.ok) {
      return NextResponse.json({ issues: result.issues }, { status: 422 });
    }
    const fileName = eInvoiceFileName(
      data.invoice.invoiceNumber,
      data.invoice.kind,
      format,
    );
    return new NextResponse(result.xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-cache",
      },
    });
  } catch (error) {
    console.error("E-invoice generation error:", error);
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}
