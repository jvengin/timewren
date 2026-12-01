/**
 * Oversigten (kalender, dashboard, klippekort, historik) er en almindelig
 * side i udvidelsen. Filnavnet er historisk (den var ny fane-siden); koden
 * ligger i src/newtab/.
 *
 * Siden åbnes med knappen "Oversigt" i popup'en. I Firefox kan brugeren også
 * vælge den som ny fane (src/background/newtabRedirect.ts). I Chrome viser
 * den lille udvidelse "TimeTrack Ny fane" (companion-newtab/) siden på nye
 * faner, og derfor står den som tilgængelig for den udvidelse i
 * `web_accessible_resources` i manifest.json.
 */
export const DASHBOARD_PAGE = "newtab.html";
