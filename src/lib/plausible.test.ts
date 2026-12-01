import { describe, expect, it } from "vitest";
import { getBrandConfigs } from "@/lib/brands/registry";
import { plausibleSiteFor, resolvePlausibleSiteId } from "./plausible";

describe("resolvePlausibleSiteId (#1380)", () => {
  const sites = { timetrack: "timetrack.dk", timewren: undefined } as Record<
    string,
    string | undefined
  >;
  const siteIdFor = (brand: string) => sites[brand];

  it("reads the instance site for both brands", () => {
    expect(resolvePlausibleSiteId(null, siteIdFor, "timetrack.dk")).toBe(
      "timetrack.dk",
    );
    expect(resolvePlausibleSiteId(undefined, siteIdFor, undefined)).toBeNull();
  });

  it("reads the brand's own site when one brand is chosen", () => {
    expect(resolvePlausibleSiteId("timetrack", siteIdFor, "other.dk")).toBe(
      "timetrack.dk",
    );
  });

  it("never falls back to the instance site for a brand without one", () => {
    expect(
      resolvePlausibleSiteId("timewren", siteIdFor, "timetrack.dk"),
    ).toBeNull();
    expect(
      resolvePlausibleSiteId("timewren", () => "  ", "timetrack.dk"),
    ).toBeNull();
  });
});

describe("plausibleSiteFor", () => {
  // An instance with only per-brand sites: no PLAUSIBLE_SITE_ID
  const perBrand = {
    timetrack: "timetrack.dk",
    timewren: "timewren.com",
  } as Record<string, string | undefined>;
  const siteIdFor = (brand: string) => perBrand[brand];

  it("reads a brand's own site with only the API key, without PLAUSIBLE_SITE_ID", () => {
    expect(plausibleSiteFor("timewren", "key", siteIdFor, undefined)).toBe(
      "timewren.com",
    );
    expect(plausibleSiteFor("timetrack", "key", siteIdFor, undefined)).toBe(
      "timetrack.dk",
    );
  });

  it("needs PLAUSIBLE_SITE_ID for both brands", () => {
    expect(plausibleSiteFor(null, "key", siteIdFor, undefined)).toBeNull();
    expect(plausibleSiteFor(null, "key", siteIdFor, "instance.dk")).toBe(
      "instance.dk",
    );
  });

  it("reads nothing without the API key", () => {
    expect(
      plausibleSiteFor("timewren", undefined, siteIdFor, "instance.dk"),
    ).toBeNull();
    expect(plausibleSiteFor(null, "", siteIdFor, "instance.dk")).toBeNull();
  });
});

describe("BRANDS_CONFIG plausibleSiteId", () => {
  it("is merged per brand", () => {
    const cfg = getBrandConfigs(
      JSON.stringify({ timewren: { plausibleSiteId: "timewren.com" } }),
    );
    expect(cfg.timewren.plausibleSiteId).toBe("timewren.com");
    expect(cfg.timetrack.plausibleSiteId).toBeUndefined();
  });

  it("rejects a non-string value", () => {
    expect(() =>
      getBrandConfigs(JSON.stringify({ timewren: { plausibleSiteId: 42 } })),
    ).toThrow(/plausibleSiteId/);
  });
});
