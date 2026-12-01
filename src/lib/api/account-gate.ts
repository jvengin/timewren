// SPDX-FileCopyrightText: 2025-present Mahope
// SPDX-License-Identifier: AGPL-3.0-only
import { TRPCError } from "@trpc/server";
import { tr } from "@/i18n/server-text";
import { resolveActiveOrgId } from "@/lib/auth/active-org";
import { db } from "@/lib/db";
import { memoize, type RequestMemo } from "@/lib/trpc/request-memo";

/**
 * Kontoens adgang til det offentlige API (REST v1 og MCP med API-nøgle).
 *
 * - Alle kald kræver modulet `public_api` i nøglens organisation (samme
 *   modulopslag som tRPC's `guardedRouter`).
 * - Skrivninger kræver et aktivt abonnement med præcis samme definition som
 *   appens `subscribedProcedure` (`resolvePlanTier`): aktiv, Gratis, gyldig
 *   prøveperiode, betalingsfrist og alt det andet den accepterer.
 * - Læsninger er tilladt uden abonnement, så en udløbet konto stadig kan
 *   hente sine egne data.
 */
export type ApiAccess = "read" | "write";

export interface ApiAccessDenial {
  status: 402 | 403;
  code: "SUBSCRIPTION_REQUIRED" | "MODULE_DISABLED";
  message: string;
}

const READ_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

/** HTTP-metoden afgør adgangen: alt andet end GET/HEAD/OPTIONS er en skrivning. */
export function accessForMethod(method: string | undefined): ApiAccess {
  return READ_METHODS.has((method ?? "").toUpperCase()) ? "read" : "write";
}

/** null = adgang; ellers den fejl, kaldet skal afvises med. */
export async function checkApiAccountAccess(input: {
  userId: string;
  /** Nøglens organisation; nøgler fra før org-migrationen har ingen. */
  organizationId: string | null | undefined;
  access: ApiAccess;
  /**
   * Requestens memo, delt med tRPC-calleren: samme nøgler som isAuthed og
   * hasActiveSubscription, så org, moduler og plan kun slås op én gang.
   */
  memo?: RequestMemo;
}): Promise<ApiAccessDenial | null> {
  const { userId, memo } = input;
  // Samme org-opløsning som isAuthed, når en nøgle kalder routeren.
  const orgId = await memoize(memo, `org:${userId}`, () =>
    resolveActiveOrgId({
      db,
      userId,
      session: { activeOrganizationId: input.organizationId ?? undefined },
    }),
  );

  // Lazy: trpc.ts og modul-middlewaren trækker hele tRPC-laget med.
  const { resolveModules, makePermissiveModules } = await import(
    "@/lib/trpc/routers/enterprise/middleware"
  );
  const modules = orgId
    ? await memoize(memo, `modules:${orgId}`, () => resolveModules(db, orgId))
    : makePermissiveModules();
  if (!modules.isEnabled("public_api")) {
    return {
      status: 403,
      code: "MODULE_DISABLED",
      message: await tr("serverErrors", "core.moduleDisabled", {
        module: "public_api",
      }),
    };
  }

  if (input.access === "read") return null;

  const { resolvePlanTier } = await import("@/lib/trpc/trpc");
  try {
    await memoize(memo, `planTier:${userId}:${orgId ?? ""}`, () =>
      resolvePlanTier({ db, memo, session: { user: { id: userId } }, orgId }),
    );
    return null;
  } catch (err) {
    if (err instanceof TRPCError && err.code === "FORBIDDEN") {
      return {
        status: 402,
        code: "SUBSCRIPTION_REQUIRED",
        message: err.message,
      };
    }
    throw err;
  }
}
