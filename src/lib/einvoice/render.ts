/**
 * One entry point for the e-invoice formats (#1359): build the model and
 * write it as Peppol BIS Billing 3.0 or OIOUBL 2.1.
 *
 * Client-safe: no DB imports.
 */

import {
  buildEInvoice,
  type EInvoiceIssue,
  type EInvoiceSource,
} from "./model";
import { oioublIssues, oioublXml } from "./oioubl";
import { peppolIssues, peppolXml } from "./peppol";

export const EINVOICE_FORMATS = ["peppol", "oioubl"] as const;
export type EInvoiceFormat = (typeof EINVOICE_FORMATS)[number];

export function isEInvoiceFormat(value: unknown): value is EInvoiceFormat {
  return (EINVOICE_FORMATS as readonly unknown[]).includes(value);
}

export type RenderResult =
  | { ok: true; xml: string }
  | { ok: false; issues: EInvoiceIssue[] };

export function renderEInvoice(
  source: EInvoiceSource,
  format: EInvoiceFormat,
): RenderResult {
  const built = buildEInvoice(source);
  if (!built.ok) return built;
  const issues =
    format === "peppol"
      ? peppolIssues(built.invoice)
      : oioublIssues(built.invoice);
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    xml:
      format === "peppol" ? peppolXml(built.invoice) : oioublXml(built.invoice),
  };
}

/** File name of the download, e.g. "Faktura_2026-0042.peppol.xml". */
export function eInvoiceFileName(
  invoiceNumber: string,
  kind: string,
  format: EInvoiceFormat,
): string {
  const safe = invoiceNumber.replace(/[^\w.-]+/g, "_");
  const prefix = kind === "credit_note" ? "Kreditnota" : "Faktura";
  return `${prefix}_${safe}.${format}.xml`;
}
