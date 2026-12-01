// SPDX-FileCopyrightText: 2025-present Mahope
// SPDX-License-Identifier: AGPL-3.0-only

import { catalogMessages } from "@/i18n/catalog-messages";
import mcpAppsCatalogs from "@/i18n/catalogs/mcpApps";
import { availableLocales, LOCALE_META, type Locale } from "@/i18n/config";
import { getBrand } from "@/lib/brand";
import { BRAND_DARK, BRAND_LIGHT } from "@/lib/brand/tokens";
import type { BrandId } from "@/lib/brand-id";
import { getBrandConfigsSafe } from "@/lib/brands/registry";
import { UI_MIME_TYPE } from "./ui-extension";
import { VIEW_SCRIPT } from "./view-script";

export type AppView = "timesheet" | "klippekort";

/** SEP-1865's protokolversion for postMessage-dialogen med værten. */
export const MCP_APPS_PROTOCOL_VERSION = "2026-01-26";

export const VIEW_URIS: Record<AppView, string> = {
  timesheet: "ui://timetrack/week-timesheet.html",
  klippekort: "ui://timetrack/klippekort-status.html",
};

/** Værktøjet, visningen kalder for at genindlæse sig selv (ugeskift, efter ret). */
const VIEW_TOOLS: Record<AppView, string> = {
  timesheet: "week_timesheet",
  klippekort: "klippekort_status",
};

interface Palette {
  accent: string;
  accentStrong: string;
  accentSoft: string;
  onAccent: string;
}

/**
 * Brandfarver for visningen. TimeWren læser BRANDS_CONFIG ved kørsel
 * (registry.ts), så en selvhoster eller multibrand-instans kan sætte egne
 * farver uden rebuild; TimeTrack bruger brand-tokens (granfarven).
 */
export function viewPalette(id: BrandId): { light: Palette; dark: Palette } {
  if (id === "timewren") {
    const c = getBrandConfigsSafe().timewren.colors;
    return {
      light: {
        accent: c.primary,
        accentStrong: c.primaryDark,
        accentSoft: c.primaryLight,
        onAccent: "#FFFFFF",
      },
      // Mørk tilstand: den lyse flade som accent på mørk bund.
      dark: {
        accent: c.primaryLight,
        accentStrong: "#FFFFFF",
        accentSoft: c.primaryDark,
        onAccent: BRAND_DARK.papir,
      },
    };
  }
  return {
    light: {
      accent: BRAND_LIGHT.gran,
      accentStrong: BRAND_LIGHT.granMoerk,
      accentSoft: BRAND_LIGHT.granLys,
      onAccent: BRAND_LIGHT.paaGran,
    },
    dark: {
      accent: BRAND_DARK.gran,
      accentStrong: BRAND_DARK.granMoerk,
      accentSoft: BRAND_DARK.granLys,
      onAccent: BRAND_DARK.paaGran,
    },
  };
}

function vars(p: Palette, n: typeof BRAND_LIGHT | typeof BRAND_DARK): string {
  return [
    `--bg:${n.papir}`,
    `--surface:${n.flade}`,
    `--line:${n.streg}`,
    `--ink:${n.blaek}`,
    `--muted:${n.graa}`,
    `--accent:${p.accent}`,
    `--accent-strong:${p.accentStrong}`,
    `--accent-soft:${p.accentSoft}`,
    `--on-accent:${p.onAccent}`,
  ].join(";");
}

function css(id: BrandId): string {
  const p = viewPalette(id);
  const light = vars(p.light, BRAND_LIGHT);
  const dark = vars(p.dark, BRAND_DARK);
  return `
:root{${light};--warn:#9A5B00;--warn-soft:#FBEFD9;--crit:#A1260D;--crit-soft:#F9E1DC;color-scheme:light dark}
:root[data-theme="dark"]{${dark};--warn:#F0B35A;--warn-soft:#3A2A10;--crit:#F08A75;--crit-soft:#3B1B14}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${dark};--warn:#F0B35A;--warn-soft:#3A2A10;--crit:#F08A75;--crit-soft:#3B1B14}}
*{box-sizing:border-box}
html,body{margin:0;background:transparent}
body{font:14px/1.45 var(--app-font,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif);color:var(--ink)}
#app{padding:16px;background:var(--bg);border-radius:12px}
h1{font-size:17px;line-height:1.3;margin:0;font-weight:650}
p{margin:4px 0 0}
.muted{color:var(--muted)}
.center{text-align:center;padding:12px 0}
.num{font-variant-numeric:tabular-nums;white-space:nowrap}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:12px}
.nav{display:flex;gap:6px}
button{font:inherit;cursor:pointer;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:6px 12px;min-height:32px}
button:hover:not(:disabled){border-color:var(--accent)}
button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
button:disabled{opacity:.5;cursor:not-allowed}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
button.primary:hover:not(:disabled){background:var(--accent-strong);border-color:var(--accent-strong)}
button.small{padding:4px 10px;min-height:28px;font-size:13px}
button.link{border:0;background:none;color:var(--accent);padding:4px 0;text-decoration:underline;text-underline-offset:2px}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:0 0 12px}
.stats div{background:var(--surface);border-radius:8px;padding:8px 10px}
.stats dt{font-size:12px;color:var(--muted)}
.stats dd{margin:0;font-size:16px;font-weight:600}
.days,.entries,.cards{list-style:none;margin:0;padding:0}
.day{border-top:1px solid var(--line);padding:8px 0}
.day.empty .day-head{color:var(--muted)}
.day-head{display:flex;justify-content:space-between;font-weight:600}
.day-name::first-letter{text-transform:uppercase}
.entry{display:flex;justify-content:space-between;gap:12px;padding:6px 0 0 10px}
.entry-main{display:flex;flex-direction:column;min-width:0}
.entry-desc{overflow-wrap:anywhere}
.entry-side{display:flex;align-items:center;gap:8px}
.tag{font-size:12px;border-radius:999px;padding:1px 8px;background:var(--surface);color:var(--muted);white-space:nowrap}
.edit{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;width:100%}
.field{display:flex;flex-direction:column;gap:2px;font-size:12px;color:var(--muted)}
.field.grow{flex:1;min-width:160px}
.field input{font:inherit;font-size:14px;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:5px 8px;min-height:32px}
.field input[type=number]{width:90px}
.actions{display:flex;gap:6px;flex-wrap:wrap}
.notice{margin-top:12px;padding:8px 10px;border-radius:8px;background:var(--surface)}
.notice.ok{background:var(--accent-soft)}
.notice.error{background:var(--crit-soft);color:var(--crit)}
.cards{display:grid;gap:10px}
.card{border:1px solid var(--line);border-radius:10px;padding:12px;display:grid;gap:8px}
.card-top{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}
.card-top>div{display:flex;flex-direction:column}
.card-client{font-weight:600}
.card-facts{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
.gauge{height:8px;border-radius:999px;background:var(--line);overflow:hidden}
.gauge-fill{height:100%;background:var(--accent);border-radius:999px}
.level-low .gauge-fill{background:var(--warn)}
.level-low .tag.level{background:var(--warn-soft);color:var(--warn)}
.level-critical .gauge-fill,.expired .gauge-fill{background:var(--crit)}
.level-critical .tag.level,.expired .tag.level{background:var(--crit-soft);color:var(--crit)}
.level-ok .tag.level{background:var(--accent-soft);color:var(--accent-strong)}
:root[data-theme="dark"] .level-ok .tag.level{color:var(--accent)}
.small-print{font-size:12px;margin-top:10px}
.foot{margin-top:12px;border-top:1px solid var(--line);padding-top:6px}
@media (max-width:420px){.stats{grid-template-columns:1fr 1fr}.entry{flex-direction:column;gap:4px}}
@media (prefers-reduced-motion:no-preference){button{transition:background-color .12s,border-color .12s}}
`;
}

/** JSON i et `<script type="application/json">` uden at kunne lukke tagget. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Tekster for alle sprog (manglende nøgler på engelsk), til visningens eget sprogvalg. */
function viewMessages(
  locales: readonly Locale[],
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const l of locales) {
    out[l] = catalogMessages("mcpApps", mcpAppsCatalogs, l);
  }
  return out;
}

/**
 * Den selvstændige HTML til en `ui://`-ressource. Ingen eksterne filer eller
 * netværkskald: CSS og script ligger i dokumentet, og data kommer fra værten
 * via postMessage. Brandnavn og farver følger kaldets brand.
 */
export function renderAppView(view: AppView, brandId: BrandId): string {
  const brandName = getBrand(brandId).name;
  // Samme sprog som brandets app (TimeTrack Cloud: da, en, de, es).
  const locales = availableLocales(brandId);
  const config = {
    view,
    tool: VIEW_TOOLS[view],
    brandName,
    appName: `${brandName} ${view}`,
    protocolVersion: MCP_APPS_PROTOCOL_VERSION,
    canCall: true,
    locales,
    intl: Object.fromEntries(locales.map((l) => [l, LOCALE_META[l].intl])),
    messages: viewMessages(locales),
  };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(brandName)}</title>
<style>${css(brandId)}</style>
</head>
<body>
<main id="app" aria-live="polite"></main>
<script type="application/json" id="mcp-app-config">${scriptJson(config)}</script>
<script>${VIEW_SCRIPT}</script>
</body>
</html>`;
}

/** `_meta.ui` på ressourcen: ingen netværksadgang, og værten må tegne en ramme. */
export const VIEW_RESOURCE_META = {
  ui: {
    csp: { connectDomains: [] as string[], resourceDomains: [] as string[] },
    prefersBorder: true,
  },
};

export function viewResourceContents(view: AppView, brandId: BrandId) {
  return {
    contents: [
      {
        uri: VIEW_URIS[view],
        mimeType: UI_MIME_TYPE,
        text: renderAppView(view, brandId),
        _meta: VIEW_RESOURCE_META,
      },
    ],
  };
}
