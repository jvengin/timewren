// SPDX-FileCopyrightText: 2025-present Mahope
// SPDX-License-Identifier: AGPL-3.0-only
import { AsyncLocalStorage } from "node:async_hooks";
import { type BrandId, getBrandId } from "@/lib/brand-id";
import { appUrlForHost } from "@/lib/brands/app-url";
import { isMultibrandEnabled, resolveBrandByHost } from "@/lib/brands/registry";
import { clientUiSupport, isInitializeMessage } from "./ui-extension";

/** Det MCP-serverfabrikken skal vide om kaldet, for at bygge app-visningerne. */
export interface McpAppsContext {
  /** Klientens UI-understøttelse: true/false hvis kaldet siger det, ellers ukendt. */
  ui: boolean | undefined;
  /** Klientens UI-svar, når kaldet er `initialize`; ellers undefined. */
  initializeUi?: boolean;
  brandId: BrandId;
  appUrl: string;
}

const store = new AsyncLocalStorage<McpAppsContext>();

/**
 * Serveren kører stateless: hver HTTP-besked får en ny MCP-server uden
 * initialize-konteksten. Svaret fra `initialize` følger derfor forbindelsen
 * selv: initialize-svaret får et `Mcp-Session-Id`, som koder klientens svar,
 * og som 2025-klienter skal sende med på alle senere kald (Streamable HTTP,
 * "Session Management"). SDK'ens stateless-tilstand validerer ikke headeren.
 * Det holder to forbindelser med samme nøgle adskilt og overlever genstart og
 * flere instanser uden delt tilstand på serveren. Headeren giver ikke adgang
 * til noget; den styrer kun, om UI-metadata følger med.
 */
const SESSION_PREFIX = "tt-ui";

/** Session-id til initialize-svaret, med klientens UI-svar indkodet. */
export function negotiationSessionId(ui: boolean): string {
  return `${SESSION_PREFIX}${ui ? "1" : "0"}.${crypto.randomUUID()}`;
}

/** UI-svaret i et session-id fra `negotiationSessionId`, ellers ukendt. */
export function uiFromSessionId(id: string | null): boolean | undefined {
  if (!id?.startsWith(SESSION_PREFIX)) return undefined;
  if (id.charAt(SESSION_PREFIX.length + 1) !== ".") return undefined;
  const flag = id.charAt(SESSION_PREFIX.length);
  if (flag === "1") return true;
  if (flag === "0") return false;
  return undefined;
}

/**
 * Klientens UI-understøttelse for kaldet: beskedens egne capabilities
 * (initialize eller 2026-07-28-envelopen), ellers svaret fra initialize, som
 * forbindelsen bærer i sit session-id.
 */
export function resolveUiSupport(
  body: unknown,
  sessionId: string | null,
): boolean | undefined {
  return clientUiSupport(body) ?? uiFromSessionId(sessionId);
}

/**
 * Giver initialize-svaret et session-id med klientens UI-svar, så de
 * efterfølgende stateless kald på samme forbindelse kender det. Rører ikke
 * andre svar, fejlsvar eller et svar, der allerede har et session-id.
 */
export function withNegotiationSession(
  res: Response,
  ctx: McpAppsContext,
): Response {
  if (ctx.initializeUi === undefined || !res.ok) return res;
  if (res.headers.has("mcp-session-id")) return res;
  const headers = new Headers(res.headers);
  headers.set("mcp-session-id", negotiationSessionId(ctx.initializeUi));
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

/**
 * Kaldets brand og app-URL (Host-headeren på en multibrand-instans, ellers
 * NEXT_PUBLIC_BRAND og NEXT_PUBLIC_APP_URL), plus om klienten har annonceret
 * UI-udvidelsen i JSON-RPC-beskeden eller i forbindelsens session-id.
 */
export async function mcpAppsContextFor(req: Request): Promise<McpAppsContext> {
  const host = req.headers.get("host");
  let body: unknown;
  if ((req.headers.get("content-type") ?? "").includes("application/json")) {
    body = await req
      .clone()
      .json()
      .catch(() => undefined);
  }
  const ui = resolveUiSupport(body, req.headers.get("mcp-session-id"));
  return {
    ui,
    // initialize bærer altid capabilities, så et manglende UI-svar er et nej.
    initializeUi: isInitializeMessage(body) ? ui === true : undefined,
    brandId: isMultibrandEnabled()
      ? resolveBrandByHost(host).key
      : getBrandId(),
    appUrl: appUrlForHost(host).replace(/\/$/, ""),
  };
}

export function runWithMcpAppsContext<T>(ctx: McpAppsContext, fn: () => T): T {
  return store.run(ctx, fn);
}

/** Kaldets kontekst; uden (tests, direkte kald) build-brandet og ukendt UI. */
export function currentMcpAppsContext(): McpAppsContext {
  return (
    store.getStore() ?? {
      ui: undefined,
      brandId: getBrandId(),
      appUrl: appUrlForHost(null).replace(/\/$/, ""),
    }
  );
}
