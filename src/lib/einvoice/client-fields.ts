/** Client router helper for the e-invoice fields (#1359). */

import { formatPeppolId, parsePeppolId } from "./identifiers";
import type { VatTreatment } from "./model";

/**
 * E-faktura-felterne (#1359) til insert/update: kun de felter kaldet har
 * sendt, så andre klienter (mobil, extension, MCP), der ikke kender dem,
 * aldrig rydder dem. Tom streng gemmes som NULL; Peppol-ID gemmes på
 * kanonisk form ("0184:12345678").
 */
export function eInvoiceClientFields(input: {
  gln?: string | null;
  peppolId?: string | null;
  buyerReference?: string | null;
  vatTreatment?: VatTreatment | null;
}) {
  const fields: {
    gln?: string | null;
    peppolId?: string | null;
    buyerReference?: string | null;
    vatTreatment?: string | null;
  } = {};
  if (input.gln !== undefined) fields.gln = input.gln || null;
  if (input.peppolId !== undefined) {
    const parsed = input.peppolId ? parsePeppolId(input.peppolId) : null;
    fields.peppolId = parsed ? formatPeppolId(parsed) : null;
  }
  if (input.buyerReference !== undefined) {
    fields.buyerReference = input.buyerReference || null;
  }
  if (input.vatTreatment !== undefined) {
    // "standard" er det samme som intet valg; NULL holder rækken uændret.
    fields.vatTreatment =
      input.vatTreatment === "standard" ? null : input.vatTreatment;
  }
  return fields;
}
