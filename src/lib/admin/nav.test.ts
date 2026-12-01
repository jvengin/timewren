import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_EXTRA_PAGES,
  ADMIN_NAV,
  type AdminCapabilities,
  adminPageLabelKey,
  canAccess,
  visibleNav,
} from "./nav";

const cloud: AdminCapabilities = { billing: true, marketing: true };
const selfHost: AdminCapabilities = { billing: false, marketing: false };

const hrefs = (sections: ReturnType<typeof visibleNav>) =>
  sections.flatMap((s) => s.items.map((i) => i.href));

describe("visibleNav", () => {
  it("shows every page to an admin on Cloud", () => {
    const all = ADMIN_NAV.flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs(visibleNav("admin", cloud))).toEqual(all);
  });

  it("hides admin-only pages from supporters", () => {
    const visible = hrefs(visibleNav("supporter", cloud));
    expect(visible).toContain("/admin/users");
    expect(visible).toContain("/admin/support");
    expect(visible).toContain("/admin/compliance");
    expect(visible).not.toContain("/admin/settings");
    expect(visible).not.toContain("/admin/webhooks");
    expect(visible).not.toContain("/admin/prospects");
    expect(visible).not.toContain("/admin/broadcasts");
  });

  it("hides billing and marketing pages on an instance without them", () => {
    const visible = hrefs(visibleNav("admin", selfHost));
    expect(visible).not.toContain("/admin/finance");
    expect(visible).not.toContain("/admin/prospects");
    expect(visible).not.toContain("/admin/roadmap");
    expect(visible).toContain("/admin/users");
    expect(visible).toContain("/admin/settings");
  });

  it("shows capability pages until the capabilities have loaded", () => {
    expect(hrefs(visibleNav("admin", undefined))).toContain("/admin/finance");
  });

  it("drops sections that end up empty", () => {
    const sections = visibleNav("supporter", cloud);
    expect(sections.every((s) => s.items.length > 0)).toBe(true);
  });
});

describe("canAccess", () => {
  it("combines role and capability", () => {
    const item = { access: "admin" as const, requires: "billing" as const };
    expect(canAccess(item, "admin", cloud)).toBe(true);
    expect(canAccess(item, "supporter", cloud)).toBe(false);
    expect(canAccess(item, "admin", selfHost)).toBe(false);
  });
});

describe("adminPageLabelKey", () => {
  it("finds the page for nested paths", () => {
    expect(adminPageLabelKey("/admin/users/abc")).toBe("nav.users");
    expect(adminPageLabelKey("/admin/stabilitet")).toBe("nav.stability");
    expect(adminPageLabelKey("/admin")).toBeNull();
    expect(adminPageLabelKey("/admin/unknown")).toBeNull();
  });
});

describe("nav labels", () => {
  it("has every label key in the da and en catalogs", () => {
    for (const lang of ["da", "en"]) {
      const catalog = JSON.parse(
        readFileSync(
          path.join(
            process.cwd(),
            "src/i18n/messages",
            lang,
            "adminShell.json",
          ),
          "utf8",
        ),
      );
      const keys = [
        ...ADMIN_NAV.flatMap((s) => [
          s.headingKey,
          ...s.items.map((i) => i.labelKey),
        ]),
        ...ADMIN_EXTRA_PAGES.map((i) => i.labelKey),
      ];
      for (const key of keys) {
        const value = key
          .split(".")
          .reduce<unknown>(
            (node, part) => (node as Record<string, unknown>)?.[part],
            catalog,
          );
        expect(typeof value, `${lang}: ${key}`).toBe("string");
      }
    }
  });

  it("points every page at a route that exists", () => {
    for (const item of [
      ...ADMIN_NAV.flatMap((s) => s.items),
      ...ADMIN_EXTRA_PAGES,
    ]) {
      const route = item.href.split("?")[0].replace(/^\/admin/, "");
      const file = path.join(
        process.cwd(),
        "src/app/(app)/admin",
        route,
        "page.tsx",
      );
      expect(() => readFileSync(file), item.href).not.toThrow();
    }
  });
});
