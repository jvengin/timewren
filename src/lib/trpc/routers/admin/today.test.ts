import { describe, expect, it } from "vitest";
import { mergeBrandRows } from "./today";

describe("mergeBrandRows", () => {
  it("joins signups, activation and subscriptions per brand", () => {
    const rows = mergeBrandRows(
      [
        { brand: "timetrack", last7: "2", last30: "9" },
        { brand: "timewren", last7: 4, last30: 6 },
      ],
      [{ brand: "timetrack", activated: "5", cohort: "7" }],
      [
        { brand: "timetrack", active: "30", trialing: "3", pastDue: "1" },
        { brand: "timewren", active: 2, trialing: 1, pastDue: 0 },
      ],
    );
    expect(rows).toEqual([
      {
        brand: "timetrack",
        signups7: 2,
        signups30: 9,
        activationCohort: 7,
        activatedInCohort: 5,
        active: 30,
        trialing: 3,
        pastDue: 1,
      },
      {
        brand: "timewren",
        signups7: 4,
        signups30: 6,
        activationCohort: 0,
        activatedInCohort: 0,
        active: 2,
        trialing: 1,
        pastDue: 0,
      },
    ]);
  });

  it("keeps a brand that only has subscriptions", () => {
    const rows = mergeBrandRows(
      [],
      [],
      [{ brand: "timewren", active: 1, trialing: 0, pastDue: 0 }],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.signups30).toBe(0);
  });
});
