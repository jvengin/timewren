/**
 * One list of admin pages for the sidebar, the command palette and the
 * breadcrumbs. Each page says who may use it and which instance features it
 * needs, so a supporter does not land on pages whose endpoints are admin-only,
 * and a self-hosted instance without billing or marketing pages does not see
 * Cloud-only pages (finance, trials, roadmap).
 *
 * `access` mirrors the procedure base of the page's main queries in
 * src/lib/trpc/routers (supporterProcedure vs adminProcedure). Hiding a page
 * here is a convenience; the endpoints keep their own checks.
 */

export type AdminRole = "admin" | "supporter";

export interface AdminCapabilities {
  /** A payment provider is configured (billing-enabled.ts). */
  billing: boolean;
  /** The build includes the marketing site (BUILD_PROFILE !== "selfhost"). */
  marketing: boolean;
  /** More than one brand is served (MULTIBRAND_ENABLED=1): show the brand filter. */
  multibrand?: boolean;
}

export type AdminCapability = keyof AdminCapabilities;

export type AdminIcon =
  | "activity"
  | "barChart"
  | "beaker"
  | "clock"
  | "fileText"
  | "laptop"
  | "layoutDashboard"
  | "mail"
  | "mailQuestion"
  | "map"
  | "messageSquare"
  | "messageSquareHeart"
  | "messageSquarePlus"
  | "monitor"
  | "settings"
  | "shield"
  | "shieldAlert"
  | "shieldCheck"
  | "trendingUp"
  | "users"
  | "wallet"
  | "webhook";

export interface AdminNavItem {
  href: string;
  /** Key in the adminShell namespace. */
  labelKey: string;
  icon: AdminIcon;
  access: AdminRole;
  requires?: AdminCapability;
}

export interface AdminNavSection {
  headingKey: string;
  items: AdminNavItem[];
}

export const ADMIN_NAV: AdminNavSection[] = [
  {
    headingKey: "sections.insights",
    items: [
      {
        href: "/admin",
        labelKey: "nav.dashboard",
        icon: "layoutDashboard",
        access: "supporter",
      },
      {
        href: "/admin/users",
        labelKey: "nav.users",
        icon: "users",
        access: "supporter",
      },
      {
        href: "/admin/prospects",
        labelKey: "nav.prospects",
        icon: "beaker",
        access: "admin",
        requires: "billing",
      },
      {
        href: "/admin/support",
        labelKey: "nav.support",
        icon: "messageSquare",
        access: "supporter",
      },
      {
        href: "/admin/finance",
        labelKey: "nav.finance",
        icon: "wallet",
        access: "supporter",
        requires: "billing",
      },
    ],
  },
  {
    headingKey: "sections.growth",
    items: [
      {
        href: "/admin/growth",
        labelKey: "nav.growth",
        icon: "trendingUp",
        access: "supporter",
      },
      {
        href: "/admin/analytics",
        labelKey: "nav.analytics",
        icon: "barChart",
        access: "supporter",
      },
      {
        href: "/admin/broadcasts",
        labelKey: "nav.broadcasts",
        icon: "mail",
        access: "admin",
      },
    ],
  },
  {
    headingKey: "sections.operations",
    items: [
      {
        href: "/admin/monitoring",
        labelKey: "nav.monitoring",
        icon: "monitor",
        access: "supporter",
      },
      {
        href: "/admin/stabilitet",
        labelKey: "nav.stability",
        icon: "shieldAlert",
        access: "admin",
      },
      {
        href: "/admin/desktop",
        labelKey: "nav.desktop",
        icon: "laptop",
        access: "admin",
      },
      {
        href: "/admin/webhooks",
        labelKey: "nav.webhooks",
        icon: "webhook",
        access: "admin",
      },
      {
        href: "/admin/email-forwarding",
        labelKey: "nav.emailForwarding",
        icon: "mailQuestion",
        access: "supporter",
      },
    ],
  },
  {
    headingKey: "sections.compliance",
    items: [
      {
        href: "/admin/compliance",
        labelKey: "nav.compliance",
        icon: "shield",
        access: "supporter",
      },
    ],
  },
  {
    headingKey: "sections.system",
    items: [
      {
        href: "/admin/feedback",
        labelKey: "nav.userFeedback",
        icon: "messageSquarePlus",
        access: "admin",
      },
      {
        href: "/admin/help-feedback",
        labelKey: "nav.helpFeedback",
        icon: "messageSquareHeart",
        access: "admin",
      },
      {
        href: "/admin/roadmap",
        labelKey: "nav.roadmap",
        icon: "map",
        access: "admin",
        requires: "marketing",
      },
      {
        href: "/admin/settings",
        labelKey: "nav.settings",
        icon: "settings",
        access: "admin",
      },
    ],
  },
];

/** Pages and tabs reachable from the command palette but not the sidebar. */
export const ADMIN_EXTRA_PAGES: AdminNavItem[] = [
  {
    href: "/admin/growth?tab=funnel",
    labelKey: "nav.onboardingFunnel",
    icon: "trendingUp",
    access: "supporter",
  },
  {
    href: "/admin/growth?tab=scenarios",
    labelKey: "nav.scenarios",
    icon: "trendingUp",
    access: "supporter",
  },
  {
    href: "/admin/analytics/retention",
    labelKey: "nav.retention",
    icon: "barChart",
    access: "supporter",
  },
  {
    href: "/admin/support/templates",
    labelKey: "nav.supportTemplates",
    icon: "fileText",
    access: "supporter",
  },
  {
    href: "/admin/beta-signups",
    labelKey: "nav.betaSignups",
    icon: "users",
    access: "admin",
    requires: "marketing",
  },
  {
    href: "/admin/monitoring/cron",
    labelKey: "nav.cronJobs",
    icon: "clock",
    access: "admin",
  },
  {
    href: "/admin/compliance?tab=security",
    labelKey: "nav.security",
    icon: "shield",
    access: "admin",
  },
  {
    href: "/admin/compliance?tab=gdpr",
    labelKey: "nav.gdpr",
    icon: "shieldCheck",
    access: "admin",
  },
  {
    href: "/admin/compliance?tab=activity",
    labelKey: "nav.activity",
    icon: "activity",
    access: "supporter",
  },
];

/** Compliance tabs and who may open them (security/GDPR endpoints are admin-only). */
export const COMPLIANCE_TAB_ACCESS = {
  security: "admin",
  gdpr: "admin",
  activity: "supporter",
} as const satisfies Record<string, AdminRole>;

export function canAccess(
  item: Pick<AdminNavItem, "access" | "requires">,
  role: AdminRole,
  capabilities: AdminCapabilities | undefined,
): boolean {
  if (item.access === "admin" && role !== "admin") return false;
  // Until the capabilities have loaded, show the page: hiding it would make the
  // sidebar jump on Cloud, where every capability is on.
  if (item.requires && capabilities && !capabilities[item.requires]) {
    return false;
  }
  return true;
}

export function visibleNav(
  role: AdminRole,
  capabilities: AdminCapabilities | undefined,
  sections: AdminNavSection[] = ADMIN_NAV,
): AdminNavSection[] {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) =>
        canAccess(item, role, capabilities),
      ),
    }))
    .filter((section) => section.items.length > 0);
}

/** Breadcrumb label for the first two path segments, e.g. /admin/users/123. */
export function adminPageLabelKey(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 2) return null;
  const pagePath = `/${segments.slice(0, 2).join("/")}`;
  for (const section of ADMIN_NAV) {
    const item = section.items.find((i) => i.href === pagePath);
    if (item) return item.labelKey;
  }
  return null;
}
