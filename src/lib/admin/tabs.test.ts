import { describe, expect, it } from "vitest";
import { adminTabHref, resolveAdminTab } from "./tabs";

const tabs = ["security", "gdpr", "activity"] as const;

describe("resolveAdminTab", () => {
  it("returns the tab from the query when it is allowed", () => {
    expect(resolveAdminTab("gdpr", tabs, "security")).toBe("gdpr");
  });

  it("falls back for a missing or unknown tab", () => {
    expect(resolveAdminTab(null, tabs, "security")).toBe("security");
    expect(resolveAdminTab("", tabs, "security")).toBe("security");
    expect(resolveAdminTab("nope", tabs, "security")).toBe("security");
  });
});

describe("adminTabHref", () => {
  it("drops ?tab= for the default tab", () => {
    const current = new URLSearchParams("tab=gdpr");
    expect(
      adminTabHref("/admin/compliance", current, "security", "security"),
    ).toBe("/admin/compliance");
  });

  it("sets ?tab= and keeps other params", () => {
    const current = new URLSearchParams("q=x");
    expect(adminTabHref("/admin/compliance", current, "gdpr", "security")).toBe(
      "/admin/compliance?q=x&tab=gdpr",
    );
  });
});
