/**
 * "Brug TimeTrack som ny fane" i Firefox (2.9.0): et valg, som er slået fra
 * fra start. Kun Firefox-buildet har det (vite build --mode firefox). Chrome-
 * buildet rører aldrig en ny fane, for Chrome Web Store tillader kun
 * `chrome_url_overrides` til at ændre den, og så overtager en udvidelse den
 * nye fane, og Chrome slår den fra, når brugeren vil have sin egen tilbage.
 * Chrome får i stedet den lille udvidelse "TimeTrack Ny fane"
 * (companion-newtab/).
 *
 * Udvidelsen har ingen `chrome_url_overrides`. I stedet sender baggrunden en
 * ny fane videre til oversigten, når brugeren selv har slået valget til og
 * givet adgang til fanerne (den valgfri tilladelse `tabs`, som skal til for
 * at læse adressen på en ny fane).
 *
 * Her står kun de rene regler, så de kan testes uden en browser. Lytterne
 * står i src/background/newtabRedirect.ts.
 */

/** Den valgfri tilladelse, valget kræver. */
export const NEW_TAB_PERMISSION: chrome.permissions.Permissions = {
  permissions: ["tabs"],
};

/**
 * Browsernes egne sider for en ny fane, uden afsluttende skråstreg. Kun de
 * adresser, en tom ny fane får; aldrig about:blank, som også er starten på
 * faner åbnet af et link eller window.open.
 */
const BROWSER_NEW_TAB_URLS = new Set([
  // Chrome, Chromium og andre Chromium-browsere
  "chrome://newtab",
  "chrome://new-tab-page",
  // Edge
  "edge://newtab",
  // Firefox: ny fane, og startsiden i et nyt vindue
  "about:newtab",
  "about:home",
  // Vivaldi
  "chrome://vivaldi-webui/startpage",
  "vivaldi://startpage",
  // Brave
  "brave://newtab",
  // Opera
  "opera://startpage",
  "chrome://startpage",
]);

function normalize(url: string): string {
  return url.trim().toLowerCase().replace(/\/$/, "");
}

/** Er adressen præcis browserens egen nye fane? */
export function isBrowserNewTabUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  return BROWSER_NEW_TAB_URLS.has(normalize(url));
}

/** En fane, hvis adresse endnu ikke er kendt. */
function isUnknownUrl(url: string | undefined | null): boolean {
  return !url || normalize(url) === "about:blank";
}

export interface NewTabDecisionInput {
  /** Valget er slået til, og tilladelsen er givet. */
  enabled: boolean;
  /** tab.pendingUrl || tab.url (eller changeInfo.url ved opdatering). */
  url: string | undefined | null;
  incognito: boolean;
  /** chrome.runtime.getURL(DASHBOARD_PAGE) */
  dashboardUrl: string;
}

/**
 * "redirect": send fanen til oversigten.
 * "wait": adressen er ikke kendt endnu; afgør det ved fanens næste
 *   indlæsning (kun for faner, der lige er oprettet).
 * "ignore": rør ikke fanen.
 *
 * Private faner røres aldrig: en udvidelsesside kan ikke vises i et privat
 * vindue, når udvidelsen deler sin tilstand med de almindelige vinduer.
 */
export function newTabDecision(
  input: NewTabDecisionInput,
): "redirect" | "wait" | "ignore" {
  if (!input.enabled || input.incognito) return "ignore";
  if (isUnknownUrl(input.url)) return "wait";
  const url = input.url as string;
  if (url.startsWith(input.dashboardUrl)) return "ignore";
  return isBrowserNewTabUrl(url) ? "redirect" : "ignore";
}

/**
 * Slår valget til: beder om tilladelsen og gemmer først valget, når
 * brugeren har sagt ja. `request` kaldes som det første, så
 * permissions.request stadig hører til brugerens klik (browseren afviser den
 * ellers). Firefox kaster med det samme uden for et brugerklik; det tæller
 * som et nej.
 */
export async function optInToNewTab(deps: {
  request: () => Promise<boolean>;
  save: () => Promise<void>;
}): Promise<boolean> {
  let granted = false;
  try {
    granted = (await deps.request()) === true;
  } catch {
    granted = false;
  }
  if (granted) await deps.save();
  return granted;
}

/** Valget i de gemte indstillinger (`extensionSettings.useAsNewTab`). */
export function isNewTabSettingOn(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { useAsNewTab?: unknown }).useAsNewTab === true
  );
}
