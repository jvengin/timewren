import { describe, expect, it } from "vitest";
import { mrrMonthOverMonth } from "./mrr";

describe("mrrMonthOverMonth", () => {
  it("compares the last two months of subscription MRR", () => {
    expect(mrrMonthOverMonth([{ mrr: 1000 }, { mrr: 1100 }])).toBeCloseTo(10);
    expect(mrrMonthOverMonth([{ mrr: 1000 }, { mrr: 900 }])).toBeCloseTo(-10);
  });

  it("has no change without two months or a base", () => {
    expect(mrrMonthOverMonth(undefined)).toBeNull();
    expect(mrrMonthOverMonth([{ mrr: 500 }])).toBeNull();
    expect(mrrMonthOverMonth([{ mrr: 0 }, { mrr: 0 }])).toBeNull();
    expect(mrrMonthOverMonth([{ mrr: 0 }, { mrr: 200 }])).toBe(100);
  });
});
