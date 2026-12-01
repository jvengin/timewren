import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FIXTURES } from "@/lib/einvoice/__fixtures__/sources";

const mocks = vi.hoisted(() => ({
  requireInvoiceRouteAccess: vi.fn(),
  routeCanAccessClient: vi.fn(),
  buildInvoicePdfProps: vi.fn(),
}));

vi.mock("@/lib/auth/route-guards", () => ({
  requireInvoiceRouteAccess: mocks.requireInvoiceRouteAccess,
  routeCanAccessClient: mocks.routeCanAccessClient,
}));
vi.mock("@/lib/invoice-pdf", () => ({
  buildInvoicePdfProps: mocks.buildInvoicePdfProps,
}));

const { GET } = await import("./route");

function call(query = "") {
  return GET(
    new NextRequest(`http://localhost/api/invoices/inv-1/einvoice${query}`),
    { params: Promise.resolve({ id: "inv-1" }) },
  );
}

/** PDF data shaped like buildInvoicePdfProps' result, from a fixture. */
function pdfData(status = "sent") {
  const f = FIXTURES["dk-standard-klippekort"];
  const seller = f.seller as NonNullable<typeof f.seller>;
  return {
    invoice: {
      ...f.invoice,
      clientId: "client-1",
      status,
      lines: f.invoice.lines.map((l, i) => ({
        ...l,
        timeEntryId: l.timeEntryId ?? null,
        sortOrder: i,
      })),
    },
    client: f.client,
    companyProfile: {
      ...seller,
      bankRegNr: "9999",
      bankAccountNr: "1111111111",
      peppolId: null,
    },
    pdfProps: {
      invoice: { relatedInvoiceNumber: null, amount: f.invoice.amount },
      companyProfile: { vatRegistered: true },
      // The template's bank details win, as on the PDF.
      template: {
        vatRate: "25.00",
        currency: "DKK",
        bankRegNumber: "1234",
        bankAccount: "0001234567",
      },
    },
  };
}

describe("GET /api/invoices/[id]/einvoice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.routeCanAccessClient.mockResolvedValue(true);
    mocks.requireInvoiceRouteAccess.mockResolvedValue({
      ok: true,
      userId: "user-1",
      orgId: "org-1",
    });
    mocks.buildInvoicePdfProps.mockResolvedValue(pdfData());
  });

  it("answers 401 without a session and loads nothing", async () => {
    mocks.requireInvoiceRouteAccess.mockResolvedValue({
      ok: false,
      status: 401,
      error: "Unauthorized",
    });
    const res = await call();
    expect(res.status).toBe(401);
    expect(mocks.buildInvoicePdfProps).not.toHaveBeenCalled();
  });

  it("needs read access to invoices and scopes to the caller", async () => {
    await call();
    expect(mocks.requireInvoiceRouteAccess).toHaveBeenCalledWith(
      expect.objectContaining({ moduleKey: "invoices", required: "read" }),
    );
    expect(mocks.buildInvoicePdfProps).toHaveBeenCalledWith({
      invoiceId: "inv-1",
      userId: "user-1",
      orgId: "org-1",
    });
  });

  it("downloads Peppol BIS 3 by default", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/xml");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="Faktura_2026-0042.peppol.xml"',
    );
    const xml = await res.text();
    expect(xml).toContain("urn:fdc:peppol.eu:2017:poacc:billing:3.0");
    expect(xml).toContain("<cbc:ID>0001234567</cbc:ID>");
    expect(xml).not.toContain("1111111111");
  });

  it("downloads OIOUBL 2.1 on request", async () => {
    const res = await call("?format=oioubl");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(
      "<cbc:CustomizationID>OIOUBL-2.1</cbc:CustomizationID>",
    );
  });

  it("rejects an unknown format", async () => {
    const res = await call("?format=pdf");
    expect(res.status).toBe(400);
  });

  it("answers 404 for an invoice the caller cannot see", async () => {
    mocks.buildInvoicePdfProps.mockResolvedValue(null);
    expect((await call()).status).toBe(404);
  });

  it("answers 403 when the member may not see the invoice's client", async () => {
    mocks.routeCanAccessClient.mockResolvedValue(false);
    const res = await call();
    expect(res.status).toBe(403);
    expect(mocks.routeCanAccessClient).toHaveBeenCalledWith({
      userId: "user-1",
      orgId: "org-1",
      clientId: "client-1",
    });
  });

  it("answers 404 for a deleted draft", async () => {
    mocks.buildInvoicePdfProps.mockResolvedValue(pdfData("deleted"));
    expect((await call()).status).toBe(404);
  });

  it("refuses any status that is not issued", async () => {
    mocks.buildInvoicePdfProps.mockResolvedValue(pdfData("cancelled"));
    expect((await call()).status).toBe(422);
  });

  it("refuses drafts", async () => {
    mocks.buildInvoicePdfProps.mockResolvedValue(pdfData("draft"));
    const res = await call();
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ issues: ["invoiceIsDraft"] });
  });

  it("lists what is missing instead of writing invalid XML", async () => {
    const data = pdfData();
    data.companyProfile.cvrNumber = "";
    mocks.buildInvoicePdfProps.mockResolvedValue(data);
    const res = await call();
    expect(res.status).toBe(422);
    // VAT registered without CVR: no VAT number can be derived either.
    expect(await res.json()).toEqual({
      issues: ["sellerCvrMissing", "sellerVatIdMissing"],
    });
  });
});
