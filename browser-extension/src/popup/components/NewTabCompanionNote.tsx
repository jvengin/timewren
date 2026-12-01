import { ExternalLink } from "lucide-react";
import { useT } from "../../i18n";
import { NEWTAB_COMPANION_URL } from "../../lib/newtab-companion";

interface NewTabCompanionNoteProps {
  /** "popup": indstillinger i popup'en. "overview": oversigtens dialog. */
  size: "popup" | "overview";
}

/**
 * Chrome-buildet har ikke "Brug TimeTrack som ny fane" (Chrome Web Store
 * tillader kun `chrome_url_overrides` til at ændre den nye fane). Her står,
 * hvor man får TimeTrack på nye faner: den lille udvidelse "TimeTrack Ny
 * fane" (companion-newtab/).
 */
export function NewTabCompanionNote({ size }: NewTabCompanionNoteProps) {
  const { t } = useT();
  const popup = size === "popup";
  return (
    <div
      className={`space-y-2 bg-[var(--color-surface-sunken)] text-[var(--color-text-tertiary)] ${
        popup ? "p-3 rounded-lg text-xs" : "p-4 rounded-[14px] text-sm"
      }`}
    >
      <p>{t("settings.newTab.companionHint")}</p>
      <a
        href={NEWTAB_COMPANION_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 font-medium text-primary-600 hover:underline"
      >
        <ExternalLink size={popup ? 14 : 16} aria-hidden="true" />
        {t("settings.newTab.companionLink")}
      </a>
    </div>
  );
}
