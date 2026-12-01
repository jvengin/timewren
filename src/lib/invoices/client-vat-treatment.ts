import { type SQL, sql } from "drizzle-orm";
import { clients } from "@/lib/db/schema";

/**
 * The client's VAT treatment as an insert value for `invoices.vatTreatment`
 * (#1359): every invoice copies it when it is created, so an issued invoice
 * never changes amount when the client changes later.
 *
 * Read in the INSERT itself with FOR SHARE instead of from a client row
 * fetched earlier: a concurrent `clients.update` holds the client's row
 * lock while it moves the drafts to the new treatment, so the insert waits
 * for it and then reads the committed value. A value read beforehand could
 * be the old one and leave a new draft behind on it.
 */
export function clientVatTreatmentSql(clientId: string): SQL<string | null> {
  return sql<
    string | null
  >`(select ${clients.vatTreatment} from ${clients} where ${clients.id} = ${clientId} for share)`;
}
