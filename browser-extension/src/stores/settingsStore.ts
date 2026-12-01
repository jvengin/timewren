import { create } from "zustand";
import { resolveWebAppUrl, WEB_APP_URL } from "../config";
import {
  type LanguageSetting,
  resolveLanguage,
  setLocale,
  t,
} from "../i18n/core";
import { withoutLegacySettings } from "../lib/legacy-settings";

export interface ExtensionSettings {
  apiUrl: string;
  autoSyncInterval: number; // minutes
  showSiteSuggestions: boolean;
  showPrepaidStatus: boolean;
  // Reminder settings
  reminderEnabled: boolean;
  reminderHour: number; // 14-18
  reminderThreshold: number; // minimum hours before reminder fires
  reminderWeekends: boolean;
  // Daily goal
  dailyGoalHours: number;
  // Oversigten (dashboard-siden) og "Brug TimeTrack som ny fane"
  useAsNewTab: boolean;
  newTabWidgets: string[];
  // Theme & display
  theme: "system" | "dark" | "light";
  badgeDisplay: "timer" | "today" | "off";
  calendarDefaultDay: "today" | "last-viewed";
  // Sprog: "auto" følger browseren, ellers da/en/de/es
  language: LanguageSetting;
}

const DEFAULT_SETTINGS: ExtensionSettings = {
  apiUrl: WEB_APP_URL,
  autoSyncInterval: 5,
  showSiteSuggestions: true,
  showPrepaidStatus: true,
  // Reminder defaults
  reminderEnabled: true,
  reminderHour: 15,
  reminderThreshold: 4,
  reminderWeekends: false,
  // Daily goal
  dailyGoalHours: 8,
  // Oversigten (dashboard-siden); ny fane er et valg, slået fra fra start
  useAsNewTab: false,
  newTabWidgets: [
    "clock",
    "todayStats",
    "timer",
    "recentEntries",
    "weeklyChart",
  ],
  // Theme & display defaults
  theme: "system",
  badgeDisplay: "timer",
  calendarDefaultDay: "today",
  language: "auto",
};

/** De gemte indstillinger uden forældede nøgler (fx newTabEnabled fra 2.8.x). */
const withoutLegacy = <T extends object>(saved: T): T =>
  withoutLegacySettings(saved) ?? saved;

/** Det, der ligger i lageret lige nu; tomt, hvis intet er gemt endnu. */
async function readStoredSettings(): Promise<Partial<ExtensionSettings>> {
  const result = await chrome.storage.local.get(["extensionSettings"]);
  const saved = result.extensionSettings;
  return typeof saved === "object" && saved !== null
    ? withoutLegacy(saved as Partial<ExtensionSettings>)
    : {};
}

interface SettingsState {
  settings: ExtensionSettings;
  isLoading: boolean;
  loadSettings: () => Promise<void>;
  updateSettings: (updates: Partial<ExtensionSettings>) => Promise<void>;
  resetSettings: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  isLoading: true,

  loadSettings: async () => {
    try {
      const result = await chrome.storage.local.get(["extensionSettings"]);
      const saved = result.extensionSettings as
        | Partial<ExtensionSettings>
        | undefined;
      if (saved && typeof saved === "object") {
        // Forældede nøgler (fx newTabEnabled fra 2.8.x) følger ikke med, og de
        // fjernes fra lageret, første gang indstillingerne indlæses
        const cleaned = withoutLegacySettings(saved);
        if (cleaned) {
          await chrome.storage.local
            .set({ extensionSettings: cleaned })
            .catch(() => undefined);
        }
        const stored = cleaned ?? saved;
        await resolveWebAppUrl().catch(() => undefined);
        const settings = { ...DEFAULT_SETTINGS, ...stored };
        setLocale(resolveLanguage(settings.language));
        set({ settings, isLoading: false });
      } else {
        set({ isLoading: false });
      }
    } catch (error) {
      console.error("Failed to load settings:", error);
      set({ isLoading: false });
    }
  },

  updateSettings: async (updates) => {
    const { settings } = get();
    if (updates.apiUrl !== undefined && updates.apiUrl !== settings.apiUrl) {
      throw new Error(t("errors.server.useSelector"));
    }
    try {
      // Der skrives oven på det, der ligger i lageret nu, ikke oven på denne
      // visnings egen kopi. Baggrunden (i Firefox følger valget "Brug TimeTrack
      // som ny fane" tilladelsen) og andre visninger kan have ændret nøgler,
      // siden visningen blev indlæst, og en forældet oversigt må ikke skrive
      // dem tilbage med de gamle værdier.
      const stored = await readStoredSettings();
      const newSettings = { ...settings, ...stored, ...updates };
      await chrome.storage.local.set({ extensionSettings: newSettings });
      setLocale(resolveLanguage(newSettings.language));
      set({ settings: newSettings });
    } catch (error) {
      console.error("Failed to save settings:", error);
    }
  },

  resetSettings: async () => {
    try {
      const settings = { ...DEFAULT_SETTINGS, apiUrl: get().settings.apiUrl };
      await chrome.storage.local.set({ extensionSettings: settings });
      setLocale(resolveLanguage(settings.language));
      set({ settings });
    } catch (error) {
      console.error("Failed to reset settings:", error);
    }
  },
}));

// Indstillingerne kan ændres uden for denne visning: baggrunden (i Firefox
// gemmer den "Brug TimeTrack som ny fane", når tilladelsen gives eller fjernes),
// popup'en eller en anden åben oversigt. Visningen følger med, så en forældet
// oversigt hverken viser eller skriver gamle værdier tilbage. Visningens egne
// skrivninger giver samme indstillinger og ændrer intet.
if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    const next: unknown = changes.extensionSettings?.newValue;
    if (typeof next !== "object" || next === null) return;
    const current = useSettingsStore.getState().settings;
    const settings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      ...withoutLegacy(next as Partial<ExtensionSettings>),
    };
    if (JSON.stringify(settings) === JSON.stringify(current)) return;
    if (settings.language !== current.language) {
      setLocale(resolveLanguage(settings.language));
    }
    useSettingsStore.setState({ settings });
  });
}
