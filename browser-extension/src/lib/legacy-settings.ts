/**
 * Indstillinger, som tidligere versioner gemte i `extensionSettings`, og som
 * ikke bruges mere. De ryddes væk, når indstillingerne indlæses, og når
 * udvidelsen opdateres, så de ikke ligger og følger med for evigt.
 *
 * - `newTabEnabled` (2.8.x): "Åbn TimeTrack på nye faner". Valget hørte til
 *   `chrome_url_overrides`, som er væk i 2.9.0. Det afløses af `useAsNewTab`
 *   (kun Firefox), som er slået fra fra start; den gamle værdi føres ikke
 *   over, for den var slået til som standard.
 */
export const LEGACY_SETTING_KEYS = ["newTabEnabled"] as const;

const SETTINGS_KEY = "extensionSettings";

/**
 * En kopi af indstillingerne uden de forældede nøgler, eller `null`, hvis der
 * ikke var nogen at fjerne.
 */
export function withoutLegacySettings<T extends object>(stored: T): T | null {
  const keys = LEGACY_SETTING_KEYS.filter((key) => key in stored);
  if (keys.length === 0) return null;
  const cleaned = { ...stored } as Record<string, unknown>;
  for (const key of keys) delete cleaned[key];
  return cleaned as T;
}

/** Fjerner de forældede nøgler fra de gemte indstillinger. */
export async function removeLegacySettings(): Promise<void> {
  try {
    const stored = (await chrome.storage.local.get([SETTINGS_KEY]))[
      SETTINGS_KEY
    ];
    if (typeof stored !== "object" || stored === null) return;
    const cleaned = withoutLegacySettings(stored);
    if (cleaned) await chrome.storage.local.set({ [SETTINGS_KEY]: cleaned });
  } catch (error) {
    console.warn("Could not clean up legacy settings:", error);
  }
}
