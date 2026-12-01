import { describe, expect, it } from "vitest";
import {
  brandFilterSchema,
  parseBrandFilter,
  selectedBrand,
  withBrandFilter,
} from "./brand-filter";

describe("parseBrandFilter", () => {
  it("accepts the known brands and both", () => {
    expect(parseBrandFilter("timetrack")).toBe("timetrack");
    expect(parseBrandFilter("timewren")).toBe("timewren");
    expect(parseBrandFilter("all")).toBe("all");
  });

  it("falls back to both brands for anything else", () => {
    expect(parseBrandFilter(null)).toBe("all");
    expect(parseBrandFilter("")).toBe("all");
    expect(parseBrandFilter("TimeWren")).toBe("all");
  });
});

describe("selectedBrand", () => {
  it("gives the brand to filter on, or null for both", () => {
    expect(selectedBrand("timewren")).toBe("timewren");
    expect(selectedBrand("all")).toBeNull();
    expect(selectedBrand(undefined)).toBeNull();
  });
});

describe("withBrandFilter", () => {
  it("sets the brand and keeps other parameters", () => {
    expect(withBrandFilter("tab=mrr", "timewren")).toBe(
      "?tab=mrr&brand=timewren",
    );
    expect(withBrandFilter("brand=timetrack", "timewren")).toBe(
      "?brand=timewren",
    );
  });

  it("removes the parameter for both brands", () => {
    expect(withBrandFilter("tab=mrr&brand=timewren", "all")).toBe("?tab=mrr");
    expect(withBrandFilter("brand=timewren", "all")).toBe("");
  });
});

describe("brandFilterSchema", () => {
  it("accepts a brand or nothing and rejects unknown brands", () => {
    expect(brandFilterSchema.parse(undefined)).toBeUndefined();
    expect(brandFilterSchema.parse("timewren")).toBe("timewren");
    expect(brandFilterSchema.safeParse("other").success).toBe(false);
  });
});
