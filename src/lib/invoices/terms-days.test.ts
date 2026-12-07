import { describe, expect, it } from "vitest";
import { invoiceTermsDays } from "./terms-days";

describe("invoiceTermsDays", () => {
  it("regner dagene mellem fakturadato og forfald", () => {
    expect(
      invoiceTermsDays(
        new Date("2026-11-30T00:00:00Z"),
        new Date("2027-02-15T00:00:00Z"),
      ),
    ).toBe(77);
    expect(invoiceTermsDays("2026-10-30", "2027-01-03")).toBe(65);
  });

  it("giver undefined uden datoer eller ved urimelige værdier", () => {
    expect(invoiceTermsDays(null, "2027-01-03")).toBeUndefined();
    expect(invoiceTermsDays("2027-01-03", "2026-10-30")).toBeUndefined();
    expect(invoiceTermsDays("2026-01-01", "2028-01-01")).toBeUndefined();
  });
});
