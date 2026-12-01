import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import da from "@/i18n/messages/da/adminShell.json";
import { TestAccountFilter, useAdminBrandFilter } from "../TestAccountFilter";

const state = vi.hoisted(() => ({
  pathname: "/admin",
  search: "",
  multibrand: true,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock("@/components/admin/AdminContext", () => ({
  useAdminContext: () => ({
    role: "admin",
    capabilities: {
      billing: true,
      marketing: true,
      multibrand: state.multibrand,
    },
  }),
}));

function ShowBrand() {
  return <p>brand={useAdminBrandFilter() ?? "both"}</p>;
}

const render = (path: string, search = "", multibrand = true) => {
  state.pathname = path;
  state.search = search;
  state.multibrand = multibrand;
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale="da"
      timeZone="Europe/Copenhagen"
      messages={{ adminShell: da }}
    >
      <TestAccountFilter>
        <ShowBrand />
      </TestAccountFilter>
    </NextIntlClientProvider>,
  );
};

describe("TestAccountFilter", () => {
  it("shows the checkbox on the prospects page", () => {
    expect(render("/admin/prospects")).toContain('type="checkbox"');
  });

  it("hides the checkbox on pages without metrics", () => {
    expect(render("/admin/settings")).not.toContain('type="checkbox"');
  });

  it("shows the brand filter on metric pages and reads it from the URL", () => {
    const html = render("/admin/finance", "?tab=mrr&brand=timewren");
    expect(html).toContain("<select");
    expect(html).toContain('<option value="timewren" selected="">');
    expect(html).toContain("brand=timewren");
  });

  it("treats an unknown brand in the URL as both brands", () => {
    expect(render("/admin/analytics", "?brand=nope")).toContain("brand=both");
  });

  it("has no brand filter on single-brand instances or other pages", () => {
    const single = render("/admin/growth", "?brand=timewren", false);
    expect(single).not.toContain("<select");
    expect(single).toContain("brand=both");
    expect(render("/admin/users", "?brand=timewren")).not.toContain("<select");
  });
});
