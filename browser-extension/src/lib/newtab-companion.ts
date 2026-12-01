/**
 * Chrome: TimeTrack som ny fane er en lille, selvstændig udvidelse, "TimeTrack
 * Ny fane" (companion-newtab/). Chrome Web Store tillader kun, at en udvidelse
 * ændrer den nye fane med `chrome_url_overrides`, og så skal den være
 * udvidelsens eneste formål. Denne udvidelse rører derfor aldrig en ny fane i
 * Chrome-buildet.
 */

/**
 * Om "TimeTrack Ny fane" kan hentes i Chrome Web Store. 2.9.0 udkommer, før den
 * findes dér, så Chrome-indstillingerne siger intet om nye faner endnu (Firefox
 * har sit valg og påvirkes ikke). Sæt den til `true` og peg
 * `NEWTAB_COMPANION_URL` på butikssiden, når den er udgivet; se
 * browser-extension/RELEASE.md.
 */
export const NEWTAB_COMPANION_AVAILABLE = false;

/**
 * Adressen i noten i Chrome-indstillingerne. Indtil butikssiden findes, er
 * det sidens afsnit om den lille udvidelse på timetrack.dk. Efter udgivelsen
 * skal den pege direkte på `https://chromewebstore.google.com/detail/<id>`.
 */
export const NEWTAB_COMPANION_URL =
  "https://timetrack.dk/browser-extension#ny-fane";
