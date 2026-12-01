# Butiksliste: TimeTrack Ny fane (Chrome Web Store)

Udkast. Intet er uploadet. Udvidelsen er en selvstændig post i Chrome Web Store,
adskilt fra TimeTrack-udvidelsen (`STORE_LISTING.md`). Kildekoden ligger i
`companion-newtab/`; `companion-newtab/README.md` forklarer, hvorfor den er en
særskilt udvidelse. Zippen laves med `npm run package:companion`.

Rækkefølgen ved første udgivelse står i `RELEASE.md`. TimeTrack 2.9.0 udkommer
uden kobling til denne udvidelse. Først oprettes posten som udkast (for at få id
og nøgle), så udgives TimeTrack 2.9.1 med det id, og først derefter sendes denne
udvidelse til review. Anmelderen skal derfor kunne hente TimeTrack 2.9.1 eller
nyere fra butikken; 2.9.0 virker ikke sammen med den.

Reglerne, teksten er skrevet efter, er de samme som i `STORE_LISTING.md`: ingen
emoji, ingen tankestreger, ingen udråbstegn, "kunde" ikke "klient", TimeTrack i
tredje person og Mads i jeg-form.

## Navn

| Sprog   | Navn              |
| ------- | ----------------- |
| Dansk   | TimeTrack Ny fane |
| English | TimeTrack New Tab |

(`_locales/da` og `_locales/en`. Standardsproget i manifestet er engelsk, så
ingen sprog falder tilbage til dansk.)

## Kort beskrivelse

Maks. 132 tegn.

**Dansk** (76 tegn)

> Viser oversigten fra TimeTrack-udvidelsen, når du åbner en ny fane i Chrome.

**English** (82 tegn)

> Shows the overview from the TimeTrack extension when you open a new tab in Chrome.

## Detaljeret beskrivelse

### Dansk

Få TimeTrack-oversigten, hver gang du åbner en ny fane i Chrome: timeren, dagens timer, ugens kalender og dine klippekort samlet på én side.

TimeTrack Ny fane er en lille udvidelse, der kun gør én ting. Den viser oversigten fra TimeTrack-udvidelsen på den nye fane. Du er allerede logget ind, for siden er TimeTrack-udvidelsens egen. Du skal ikke logge ind to gange.

**Det kræver udvidelsen**

TimeTrack-udvidelsen (TimeTrack - Tidsregistrering) i Chrome, version 2.9.1 eller nyere, og en TimeTrack-konto, som du kan oprette gratis på timetrack.dk, uden betalingskort. Mangler TimeTrack-udvidelsen, eller er den for gammel, står der en kort besked med et link til den.

**Det samler den ikke**

Ingen data. Udvidelsen har ingen tilladelser, ingen baggrundsproces og ingen netværkskald, og den kan ikke læse dine faner eller de sider, du besøger. Vil du have Chromes egen nye fane igen, fjerner du blot udvidelsen.

**Hvem står bag**

Mads Holst Jensen bygger og driver TimeTrack fra Danmark og svarer selv på support. Skriv til support@timetrack.dk.

### English

Get the TimeTrack overview every time you open a new tab in Chrome: the timer, today's hours, this week's calendar and your prepaid cards on one page.

TimeTrack New Tab is a small extension that does one thing. It shows the overview from the TimeTrack extension on the new tab. You are already signed in, because the page belongs to the TimeTrack extension. You do not sign in twice.

**What you need**

The TimeTrack extension (TimeTrack - Tidsregistrering) in Chrome, version 2.9.1 or later, and a TimeTrack account, which you can create for free at timetrack.dk, no credit card needed. If the TimeTrack extension is missing or too old, the new tab shows a short message with a link to it.

**What it does not collect**

No data. The extension has no permissions, no background process and no network calls, and it cannot read your tabs or the pages you visit. To get Chrome's own new tab back, just remove the extension.

**Who is behind it**

Mads Holst Jensen builds and runs TimeTrack from Denmark and answers support himself. Write to support@timetrack.dk.

## Kategori

Produktivitet (Productivity)

## Sprog

Dansk, engelsk

## Skærmbilleder (1280 × 800)

`node scripts/verify-newtab.mjs <mappe>` gemmer skærmbilleder i 1280 × 800.
Brug disse (alle data er opdigtede; billederne viser ingen rigtige kunder):

1. `07-ny-fane-udvidelse-logget-ind.png`: oversigten på den nye fane
2. `08-ny-fane-udvidelse-mangler.png`: beskeden, når TimeTrack-udvidelsen mangler
3. `09-ny-fane-udvidelse-mangler-moerk.png`: samme i mørk tilstand

## Øvrige felter

- Hjemmeside: https://timetrack.dk/browser-extension
- Support: support@timetrack.dk
- Privatlivspolitik: https://timetrack.dk/privacy (udvidelsens egen står i `companion-newtab/PRIVACY_POLICY.md`)
- Formål (single purpose): Viser TimeTrack-oversigten på Chromes nye fane. / Shows the TimeTrack overview on Chrome's new tab.

## Begrundelse for tilladelser (Privacy practices)

| Felt                   | Svar                                                                                                                                                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tilladelser            | Ingen. Manifestet har hverken `permissions`, `host_permissions` eller `optional_permissions`.                                                                                                                                      |
| Den nye fane           | `chrome_url_overrides.newtab` er udvidelsens eneste formål og den eneste måde, den ændrer browseren på. Chrome Web Store tillader kun ændringen via URL Overrides API'et, og udvidelsen bruger ingen anden vej (ingen omdirigering, ingen `tabs`). |
| Host-tilladelser       | Ingen. Siden sætter `chrome-extension://omfnfamlmdfaobhcphdfhcnihcllekof/newtab.html` ind i en ramme. TimeTrack-udvidelsen tillader det kun for denne udvidelse (`web_accessible_resources` med `extension_ids`).                      |
| Remote code            | Nej. Alt JavaScript ligger i pakken (`script-src 'self'`).                                                                                                                                                                        |
| Brugerdata             | Ingen indsamles, gemmes eller sendes. Alle felterne i "Data usage" forbliver uafkrydsede.                                                                                                                                          |
| Test af anmelder       | Kræver TimeTrack-udvidelsen i version 2.9.1 eller nyere (`omfnfamlmdfaobhcphdfhcnihcllekof`). Installér den, og åbn en ny fane: oversigten vises. Uden TimeTrack-udvidelsen, eller med en ældre version end 2.9.1, vises beskeden med linket. Testkontoens oplysninger skrives i dashboardets felt til testinstruktioner (_Test instructions_), ikke i en mail til support. Teksten står nedenfor. |

## Testinstruktioner (indsættes i dashboardets felt _Test instructions_)

Engelsk, til anmelderen. Testkontoens mail og adgangskode hentes fra Bitwarden
og skrives direkte i feltet. De må ikke stå i repoet, i en mail til support eller
i dette dokument.

> This extension only shows the overview of the TimeTrack extension on Chrome's new tab. It needs the TimeTrack extension, version 2.9.1 or later, from the Chrome Web Store: https://chromewebstore.google.com/detail/omfnfamlmdfaobhcphdfhcnihcllekof
>
> 1. Install the TimeTrack extension (version 2.9.1 or later) and this extension.
> 2. Open the TimeTrack extension's popup and sign in with the test account: email `<TEST ACCOUNT EMAIL>`, password `<TEST ACCOUNT PASSWORD>`.
> 3. Open a new tab. The TimeTrack overview appears, already signed in.
> 4. To see the fallback, turn off or remove the TimeTrack extension and open a new tab. A short message with a link to the TimeTrack extension appears. The same message appears if the installed TimeTrack extension is older than 2.9.1.
>
> This extension has no permissions and collects no data.

## Fakta bag teksten

| Påstand                                            | Kilde                                                                                       |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Ingen tilladelser, kun den nye fane                | `companion-newtab/manifest.json`; `scripts/build-output.test.mjs` fejler ellers             |
| Ingen netværkskald, intet lager                    | `companion-newtab/newtab.js`; samme test og `verify-newtab.mjs` (siden har intet `storage`) |
| Rammen bruger TimeTrack-udvidelsens login          | `scripts/verify-newtab.mjs`, del 2                                                          |
| Besked med link, når TimeTrack-udvidelsen mangler  | `scripts/verify-newtab.mjs`, del 2                                                          |
| Kræver TimeTrack 2.9.1 eller nyere                 | `web_accessible_resources` for Ny fane kommer i 2.9.1 (`RELEASE.md`)                         |
| Gratis konto uden betalingskort                    | Som i `STORE_LISTING.md`                                                                    |
