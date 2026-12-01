/**
 * Admin pages with tabs keep the active tab in `?tab=` so links from the
 * command palette, the sidebar and old standalone pages land on the right tab,
 * and a reload or a shared link keeps it.
 */
export function resolveAdminTab<T extends string>(
  value: string | null | undefined,
  allowed: readonly T[],
  fallback: T,
): T {
  if (!value) return fallback;
  return (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** Query string for a tab; the default tab gets a clean URL without `?tab=`. */
export function adminTabHref<T extends string>(
  pathname: string,
  current: URLSearchParams | null,
  tab: T,
  fallback: T,
): string {
  const params = new URLSearchParams(current?.toString() ?? "");
  if (tab === fallback) params.delete("tab");
  else params.set("tab", tab);
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}
