"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { createContext, type ReactNode, useContext, useState } from "react";
import { useAdminContext } from "@/components/admin/AdminContext";
import {
  BRAND_FILTER_PARAM,
  BRAND_FILTER_VALUES,
  type BrandFilter,
  parseBrandFilter,
  withBrandFilter,
} from "@/lib/admin/brand-filter";

const TestAccountContext = createContext(false);
const BrandFilterContext = createContext<BrandFilter>("all");

export function useIncludeTestAccounts() {
  return useContext(TestAccountContext);
}

/**
 * The brand chosen in `?brand=` on the metric pages (#1380), or undefined for
 * both brands, ready to pass as the `brand` input of a metric procedure.
 */
export function useAdminBrandFilter(): BrandFilter | undefined {
  const brand = useContext(BrandFilterContext);
  return brand === "all" ? undefined : brand;
}

const TEST_FILTER_PAGES = [
  "/admin",
  "/admin/analytics",
  "/admin/analytics/retention",
  "/admin/finance",
  "/admin/growth",
  "/admin/users",
  "/admin/desktop",
  "/admin/prospects",
];

/** Metric pages whose procedures take the brand filter. */
const BRAND_FILTER_PAGES = [
  "/admin/analytics",
  "/admin/analytics/retention",
  "/admin/finance",
  "/admin/growth",
];

export function TestAccountFilter({ children }: { children: ReactNode }) {
  const t = useTranslations("adminShell");
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { capabilities } = useAdminContext();
  const [includeTestAccounts, setIncludeTestAccounts] = useState(false);
  const showFilter = TEST_FILTER_PAGES.includes(pathname);
  // Single-brand instances (self-hosted TimeWren) get no brand choice
  const showBrand =
    !!capabilities?.multibrand && BRAND_FILTER_PAGES.includes(pathname);
  const brand = showBrand
    ? parseBrandFilter(searchParams.get(BRAND_FILTER_PARAM))
    : "all";

  const setBrand = (value: BrandFilter) => {
    router.replace(
      `${pathname}${withBrandFilter(searchParams.toString(), value)}`,
      { scroll: false },
    );
  };

  return (
    <TestAccountContext.Provider value={includeTestAccounts}>
      <BrandFilterContext.Provider value={brand}>
        {(showFilter || showBrand) && (
          <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2">
            {showFilter && (
              <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={includeTestAccounts}
                  onChange={(event) =>
                    setIncludeTestAccounts(event.target.checked)
                  }
                />
                {t("includeTestAccounts")}
              </label>
            )}
            {showBrand && (
              <label className="flex min-h-11 items-center gap-2 text-sm">
                {t("brandFilter.label")}
                <select
                  className="min-h-11 rounded-md border border-gray-300 bg-white px-2 text-sm dark:border-gray-600 dark:bg-gray-800"
                  value={brand}
                  onChange={(event) =>
                    setBrand(parseBrandFilter(event.target.value))
                  }
                >
                  {BRAND_FILTER_VALUES.map((value) => (
                    <option key={value} value={value}>
                      {t(`brandFilter.${value}`)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
        {children}
      </BrandFilterContext.Provider>
    </TestAccountContext.Provider>
  );
}
