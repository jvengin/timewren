import { describe, expect, it } from "vitest";
import { eInvoiceClientFields } from "./client-fields";

describe("eInvoiceClientFields", () => {
  it("leaves fields a caller did not send untouched", () => {
    // Mobile, extension and MCP update clients without these fields.
    expect(eInvoiceClientFields({})).toEqual({});
  });

  it("clears empty values and stores the Peppol ID canonically", () => {
    expect(
      eInvoiceClientFields({
        gln: "",
        peppolId: "iso6523-actorid-upis::0184 : 12345678",
        buyerReference: "",
        vatTreatment: "standard",
      }),
    ).toEqual({
      gln: null,
      peppolId: "0184:12345678",
      buyerReference: null,
      vatTreatment: null,
    });
  });

  it("keeps real values", () => {
    expect(
      eInvoiceClientFields({
        gln: "5798000000001",
        peppolId: null,
        buyerReference: "ATT-4711",
        vatTreatment: "reverse_charge",
      }),
    ).toEqual({
      gln: "5798000000001",
      peppolId: null,
      buyerReference: "ATT-4711",
      vatTreatment: "reverse_charge",
    });
  });
});
