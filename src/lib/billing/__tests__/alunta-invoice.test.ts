import { describe, expect, it } from "vitest";
import type { AluntaInvoice } from "@/lib/alunta";
import {
  aluntaInvoiceNumber,
  isOwnAluntaInvoice,
  toInvoiceHistoryItem,
} from "../alunta-invoice";

// The shape Alunta's /invoices returns today: `number` is a number, and there
// is no `invoice_number` or `pdf_url`.
const current = {
  uuid: "0b6f6a4e-1c1e-4a55-9a7e-2f3c6d1a9b10",
  number: 1042,
  document_number: 1042,
  status: "paid",
  total: 7425,
  currency: "DKK",
  date: "2026-11-29",
  created_at: "2026-11-29T08:00:00Z",
  customer: { uuid: "cust-a" },
} as unknown as AluntaInvoice;

describe("toInvoiceHistoryItem", () => {
  it("reads the invoice number from Alunta's current `number` field", () => {
    const row = toInvoiceHistoryItem(current);
    expect(row.number).toBe("1042");
    expect(row.hasPdf).toBe(true);
    expect(row.createdAt).toBe("2026-11-29T08:00:00Z");
  });

  it("falls back to the older invoice_number field", () => {
    const legacy = {
      ...current,
      number: undefined,
      document_number: undefined,
      invoice_number: "TT-7",
    } as unknown as AluntaInvoice;
    expect(aluntaInvoiceNumber(legacy)).toBe("TT-7");
  });

  it("returns null when no number is set", () => {
    const none = {
      ...current,
      number: null,
      document_number: null,
    } as unknown as AluntaInvoice;
    expect(aluntaInvoiceNumber(none)).toBeNull();
  });
});

describe("isOwnAluntaInvoice", () => {
  it("accepts the account's own invoice", () => {
    expect(isOwnAluntaInvoice(current, "cust-a")).toBe(true);
  });

  it("rejects another customer's invoice", () => {
    expect(isOwnAluntaInvoice(current, "cust-b")).toBe(false);
  });

  it("rejects when the account has no Alunta customer", () => {
    expect(isOwnAluntaInvoice(current, null)).toBe(false);
    const noCustomer = { ...current, customer: null } as AluntaInvoice;
    expect(isOwnAluntaInvoice(noCustomer, undefined)).toBe(false);
  });
});
