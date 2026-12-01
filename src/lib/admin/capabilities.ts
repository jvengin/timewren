import { isBillingEnabled } from "@/lib/billing/billing-enabled";
import { isMultibrandEnabled } from "@/lib/brands/registry";
import { isDemoMode } from "@/lib/demo/demo-mode";
import { isMailTransportConfigured } from "@/lib/email/transport";
import { isMarketingEnabled } from "@/lib/marketing-guard";
import { isPlausibleConfigured } from "@/lib/plausible";
import { deployedVersion } from "@/lib/pwa/version";
import {
  backupStatus,
  compareRelease,
  latestRelease,
  updateCheckApplies,
  updateCheckEnabled,
  updateCheckLocked,
} from "./instance-operations";
import type { AdminCapabilities } from "./nav";

/**
 * Which instance features the admin panel can rely on. Server-only: reads env
 * through the existing gates, returns booleans only (no keys reach the browser).
 */
export function adminCapabilities(): AdminCapabilities {
  return {
    billing: isBillingEnabled(),
    marketing: isMarketingEnabled(),
    multibrand: isMultibrandEnabled(),
  };
}

/**
 * Instance facts for Settings → Instance (admin only): what a self-hoster
 * needs to see at a glance. Booleans and the deployed version, no secrets.
 */
export function adminInstanceInfo() {
  return {
    ...adminCapabilities(),
    version: deployedVersion(),
    mail: isMailTransportConfigured(),
    analytics: isPlausibleConfigured(),
    demo: isDemoMode(),
  };
}

export async function adminInstanceOperations(updateSetting: string | null) {
  // The check compares with TimeWren releases, so only the selfhost build
  // runs it; TimeTrack Cloud makes no request and shows "not relevant".
  const applies = updateCheckApplies();
  const enabled = applies && updateCheckEnabled(updateSetting);
  const [latest, backup] = await Promise.all([
    enabled ? latestRelease() : null,
    backupStatus(),
  ]);
  return {
    ...backup,
    update: {
      applies,
      enabled,
      locked: updateCheckLocked(),
      latest,
      status: latest ? compareRelease(deployedVersion(), latest) : null,
    },
  };
}
