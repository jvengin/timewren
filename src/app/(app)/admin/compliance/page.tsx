"use client";

import { Activity, Shield, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAdminContext } from "@/components/admin/AdminContext";
import { ActivityView } from "@/components/admin/views/ActivityView";
import { GdprView } from "@/components/admin/views/GdprView";
import { SecurityView } from "@/components/admin/views/SecurityView";
import { useAdminTab } from "@/hooks/useAdminTab";
import { COMPLIANCE_TAB_ACCESS, canAccess } from "@/lib/admin/nav";

const TABS = ["security", "gdpr", "activity"] as const;
type Tab = (typeof TABS)[number];

const tabMeta: Record<Tab, { labelKey: string; icon: React.ElementType }> = {
  security: { labelKey: "nav.security", icon: Shield },
  gdpr: { labelKey: "nav.gdpr", icon: ShieldCheck },
  activity: { labelKey: "nav.activity", icon: Activity },
};

export default function CompliancePage() {
  const t = useTranslations("adminShell");
  const { role } = useAdminContext();
  // Security and GDPR endpoints are admin-only; supporters get the audit log.
  const allowed = TABS.filter((tab) =>
    canAccess({ access: COMPLIANCE_TAB_ACCESS[tab] }, role, undefined),
  );
  const [activeTab, setActiveTab] = useAdminTab(
    allowed,
    allowed[0] ?? "activity",
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">
          {t("nav.compliance")}
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          {t(`compliance.desc.${activeTab}`)}
        </p>
      </div>

      <div className="border-b border-gray-200">
        <nav className="flex gap-4 overflow-x-auto">
          {allowed.map((tab) => {
            const { labelKey, icon: Icon } = tabMeta[tab];
            return (
              <button
                key={tab}
                type="button"
                aria-current={activeTab === tab ? "true" : undefined}
                onClick={() => setActiveTab(tab)}
                className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-1 py-3 text-sm font-medium transition-colors ${
                  activeTab === tab
                    ? "border-brand-500 text-brand-600"
                    : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700"
                }`}
              >
                <Icon className="h-4 w-4" />
                {t(labelKey)}
              </button>
            );
          })}
        </nav>
      </div>

      {activeTab === "security" && <SecurityView />}
      {activeTab === "gdpr" && <GdprView />}
      {activeTab === "activity" && <ActivityView />}
    </div>
  );
}
