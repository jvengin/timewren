import { useEffect, useState } from "react";
import { NEW_TAB_PERMISSION, optInToNewTab } from "../lib/newtab-redirect";
import { useSettingsStore } from "../stores/settingsStore";

/**
 * "Brug TimeTrack som ny fane" i Firefox' indstillinger (popup'en og
 * oversigten). Kun Firefox-buildet bruger den; Chrome har den lille
 * udvidelse "TimeTrack Ny fane" i stedet (se NewTabCompanionNote).
 *
 * Valget virker kun sammen med den valgfri tilladelse `tabs`, så det vises
 * som slået til, når begge dele er på plads.
 *
 * Tilladelsen bedes om, før noget andet ventes på: browseren kræver, at
 * permissions.request kaldes direkte fra brugerens klik. Valget gemmes først,
 * når brugeren har sagt ja; siger brugeren nej, ændres intet. Lukker
 * popup'en, mens browseren spørger, gemmer baggrunden valget, når
 * tilladelsen er givet (src/background/newtabRedirect.ts).
 */
export function useNewTabSetting() {
  const settingOn = useSettingsStore((s) => s.settings.useAsNewTab);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const [granted, setGranted] = useState(false);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let current = true;
    const refresh = () => {
      chrome.permissions
        .contains(NEW_TAB_PERMISSION)
        .then((ok) => {
          if (current) setGranted(ok === true);
        })
        .catch(() => {});
    };
    refresh();
    chrome.permissions.onAdded.addListener(refresh);
    chrome.permissions.onRemoved.addListener(refresh);
    return () => {
      current = false;
      chrome.permissions.onAdded.removeListener(refresh);
      chrome.permissions.onRemoved.removeListener(refresh);
    };
  }, []);

  const setEnabled = async (on: boolean) => {
    setDenied(false);
    if (!on) {
      await updateSettings({ useAsNewTab: false });
      // Adgangen til fanerne bruges kun til dette valg
      const removed = await chrome.permissions
        .remove(NEW_TAB_PERMISSION)
        .catch(() => false);
      if (removed) setGranted(false);
      return;
    }
    const ok = await optInToNewTab({
      request: () => chrome.permissions.request(NEW_TAB_PERMISSION),
      save: () => updateSettings({ useAsNewTab: true }),
    });
    setGranted(ok);
    if (!ok) setDenied(true);
  };

  return { checked: settingOn && granted, denied, setEnabled };
}
