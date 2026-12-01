"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";
import { adminTabHref, resolveAdminTab } from "@/lib/admin/tabs";

/** Active tab of an admin page, kept in `?tab=` (see src/lib/admin/tabs.ts). */
export function useAdminTab<T extends string>(
  allowed: readonly T[],
  fallback: T,
): [T, (tab: T) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const active = resolveAdminTab(searchParams.get("tab"), allowed, fallback);
  const setTab = useCallback(
    (tab: T) => {
      router.replace(adminTabHref(pathname, searchParams, tab, fallback), {
        scroll: false,
      });
    },
    [router, pathname, searchParams, fallback],
  );
  return [active, setTab];
}
