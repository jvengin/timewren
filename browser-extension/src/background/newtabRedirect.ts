/**
 * "Brug TimeTrack som ny fane" i Firefox: sender en ny fane videre til
 * oversigten, når brugeren har slået valget til og givet adgang til fanerne.
 * Reglerne står i src/lib/newtab-redirect.ts.
 *
 * Kun Firefox-buildet registrerer lytterne (background/index.ts kalder
 * registerNewTabRedirect under `import.meta.env.MODE === "firefox"`, så
 * koden ikke er med i Chrome-buildet). Chrome Web Store tillader ikke, at en
 * udvidelse ændrer den nye fane på anden vis end med `chrome_url_overrides`,
 * og Chrome-buildet rører derfor aldrig en ny fane; dér findes den lille
 * udvidelse "TimeTrack Ny fane" (companion-newtab/).
 *
 * Lytterne registreres synkront, når baggrunden indlæses, så en
 * event-side, der vågner til tabs.onCreated, når at få hændelsen. Valget og
 * tilladelsen huskes i hukommelsen og læses igen, når de ændres, og når
 * baggrunden starter forfra.
 */
import {
  isNewTabSettingOn,
  NEW_TAB_PERMISSION,
  newTabDecision,
} from "../lib/newtab-redirect";
import { DASHBOARD_PAGE } from "../lib/overview-page";

const SETTINGS_KEY = "extensionSettings";

async function readSettings(): Promise<Record<string, unknown>> {
  try {
    const stored = (await chrome.storage.local.get([SETTINGS_KEY]))[
      SETTINGS_KEY
    ];
    return typeof stored === "object" && stored !== null
      ? (stored as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Tilladelsen og valget hører sammen. Gives eller fjernes tilladelsen, følger
 * valget med, også når popup'en blev lukket af browserens spørgsmål, før den
 * nåede at gemme det (Firefox lukker den nogle gange), eller brugeren
 * trækker tilladelsen tilbage i browserens egne indstillinger.
 */
async function syncSettingWithPermission(granted: boolean): Promise<void> {
  const settings = await readSettings();
  if (isNewTabSettingOn(settings) === granted) return;
  await chrome.storage.local
    .set({ [SETTINGS_KEY]: { ...settings, useAsNewTab: granted } })
    .catch(() => {});
}

const includesNewTabPermission = (p?: chrome.permissions.Permissions) =>
  p?.permissions?.some((name) =>
    NEW_TAB_PERMISSION.permissions?.includes(name),
  );

export function registerNewTabRedirect(): void {
  let settingOn = false;
  let permissionGranted = false;

  async function readPermission(): Promise<boolean> {
    try {
      return await chrome.permissions.contains(NEW_TAB_PERMISSION);
    } catch {
      return false;
    }
  }

  async function load(): Promise<void> {
    const [settings, granted] = await Promise.all([
      readSettings(),
      readPermission(),
    ]);
    settingOn = isNewTabSettingOn(settings);
    permissionGranted = granted;
  }

  let ready = load();

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes[SETTINGS_KEY]) {
      settingOn = isNewTabSettingOn(changes[SETTINGS_KEY].newValue);
    }
  });

  const reloadPermission = () => {
    ready = readPermission().then((granted) => {
      permissionGranted = granted;
    });
  };
  chrome.permissions.onAdded.addListener((added) => {
    reloadPermission();
    if (includesNewTabPermission(added)) void syncSettingWithPermission(true);
  });
  chrome.permissions.onRemoved.addListener((removed) => {
    reloadPermission();
    if (includesNewTabPermission(removed)) {
      void syncSettingWithPermission(false);
    }
  });

  /** Nye faner, hvis adresse ikke var kendt, da de blev oprettet. */
  const awaitingUrl = new Set<number>();

  async function decide(
    tab: chrome.tabs.Tab,
    url: string | undefined,
  ): Promise<"redirect" | "wait" | "ignore"> {
    await ready;
    return newTabDecision({
      enabled: settingOn && permissionGranted,
      url,
      incognito: tab.incognito,
      dashboardUrl: chrome.runtime.getURL(DASHBOARD_PAGE),
    });
  }

  async function redirect(tabId: number): Promise<void> {
    try {
      await chrome.tabs.update(tabId, {
        url: chrome.runtime.getURL(DASHBOARD_PAGE),
      });
    } catch {
      // Fanen er lukket imens
    }
  }

  chrome.tabs.onCreated.addListener((tab) => {
    const tabId = tab.id;
    if (tabId === undefined) return;
    void decide(tab, tab.pendingUrl || tab.url).then((action) => {
      if (action === "redirect") void redirect(tabId);
      else if (action === "wait") awaitingUrl.add(tabId);
    });
  });

  // Kun faner, der lige er oprettet uden kendt adresse. En genindlæsning af en
  // fane, der allerede var åben, når aldrig hertil.
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (!awaitingUrl.has(tabId)) return;
    if (changeInfo.status !== "loading" && !changeInfo.url) return;
    const url = changeInfo.url || tab.pendingUrl || tab.url;
    void decide(tab, url).then((action) => {
      if (action === "wait") return;
      awaitingUrl.delete(tabId);
      if (action === "redirect") void redirect(tabId);
    });
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    awaitingUrl.delete(tabId);
  });
}
