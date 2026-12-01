# TimeWren Browser Extension

Track time without leaving the browser. Start and stop a timer, add time entries and see the status of your prepaid hour packages ("klippekort"). Works with TimeWren Cloud and with your own self-hosted server.

Licensed under the [MIT License](LICENSE). The rest of the TimeWren monorepo is AGPL-3.0, see the root `LICENSE`.

## Features

- Timer with start, pause and stop
- Quick time entry with project and client pickers
- Prepaid hour package status
- Overview page (calendar, widgets, prepaid cards, history), opened from the popup. On new tabs: Firefox has an opt-in setting; Chrome gets a separate companion extension, TimeTrack Ny fane, which is not published yet
- Sync with the TimeWren web app
- Keyboard shortcuts: Alt+Shift+T opens the popup, Alt+Shift+S toggles the timer
- Interface languages: Danish, English, German and Spanish

## New tab and overview

Neither build overrides the browser's new tab (`chrome_url_overrides`). Chrome
treats an extension that overrides the new tab as a new tab takeover: when
users chose to get their new tab back in Chrome's prompt, Chrome disabled the
whole extension, and re-enabling it brought the override back. Until 2.8.1 the
extension did override it, with a setting to turn it off; 2.9.0 removed the
override, that setting, the fallback search page and the `search` permission.

The overview (calendar, dashboard widgets, prepaid cards and history) is an
ordinary extension page, `newtab.html` (the name is historical; the code lives
in `src/newtab/`). The **Overview** button (**Oversigt** in Danish) in the
popup header opens it with `chrome.tabs.create`, which needs no permission.

Showing the overview on new tabs differs by browser, because the Chrome Web
Store policy says "overriding the Chrome New Tab Page through any means other
than the URL Overrides API is not permitted", while Mozilla allows an opt-in.

| | Chrome build (`dist/`) | Firefox build (`dist-firefox/`) |
| --- | --- | --- |
| New tab | Never touched. No redirect code, no `tabs` permission, no toggle. | Opt-in **Use TimeTrack as new tab**, off by default. |
| Settings | Nothing about new tabs until the companion is published (then a note with a link to it). | The toggle. |
| How | The companion extension **TimeTrack Ny fane** (below), not published yet. | A background redirect, optional `tabs` permission. |

### Chrome: the companion extension

The URL Overrides API (`chrome_url_overrides.newtab`) is only allowed for an
extension whose single purpose is the new tab, so the new tab lives in a second,
separate extension: **TimeTrack Ny fane** (**TimeTrack New Tab**), in
[`companion-newtab/`](companion-newtab/README.md). It has no permissions, no
background and no network calls. Its page puts the main extension's overview
(`newtab.html`) in a full-size frame. The frame has the main extension's own
origin, so it uses the main extension's storage and login: there is no second
sign-in, and the companion cannot read the token. The main extension will allow
this for the companion only (`web_accessible_resources` with `extension_ids` in
`manifest.json`). If the main extension is missing, turned off or too old to
allow it, the companion page shows a short message with a link to it.

**Status: not coupled yet.** The companion has no id in the Chrome Web Store, so
2.9.0 ships without the `web_accessible_resources` entry, and the Chrome
settings say nothing about new tabs (`NEWTAB_COMPANION_AVAILABLE` is `false` in
`src/lib/newtab-companion.ts`). The development id of the companion
(`scripts/dev-ids.mjs`) must never be in what is published: `test:build` and
`npm run check:release-ids` (run by `extension-publish.yml` before anything is
built or uploaded) fail if it is. 2.9.1 adds the store id, and the companion is
submitted after that; [RELEASE.md](RELEASE.md) has the order and what to change
when the companion is published (the entry, the key, the note and its link).

The companion's id comes from the `key` in its manifest
(`scripts/extension-id.mjs`), and `test:build` fails if `manifest.json` allows a
different id.

### Firefox: opt-in redirect

**Use TimeTrack as new tab** (**Brug TimeTrack som ny fane**) is an opt-in
setting, off by default, in the popup settings and in the overview's settings
dialog. Users who had the 2.8.1 setting on start with it off, since it is a new
key (`useAsNewTab`), and the legacy `newTabEnabled` key is removed from storage
when the settings load and when the extension updates
(`src/lib/legacy-settings.ts`).

The redirect code is only in the Firefox build: `background/index.ts` calls
`registerNewTabRedirect()` under `import.meta.env.MODE === "firefox"`, and the
settings pick the toggle or the companion note the same way. `npm run test:build`
fails if the Chrome build has `chrome_url_overrides`, a `tabs` permission or any
of the redirect code, or if the Firefox build lacks the opt-in.

- Turning it on asks for the optional `tabs` permission
  (`optional_permissions`), which is needed to read the address of a new tab.
  Users who never opt in get no permission prompt, also not on update. The
  request runs straight from the click (browsers require a user gesture), and
  the setting is saved only after the user has granted it. If the popup closes
  while the browser asks, the background saves the setting when the permission
  arrives, and turns it off when the permission is taken back. Turning it off
  removes the permission.
- The setting counts as on only when both the setting and the permission are
  there. The background (`src/background/newtabRedirect.ts`) keeps both in
  memory, reloads them on `storage.onChanged`, `permissions.onAdded` and
  `onRemoved`, and when the event page starts again. Its listeners are
  registered synchronously when the background loads, so a page woken by
  `tabs.onCreated` gets the event.
- `tabs.onCreated` reads `tab.pendingUrl || tab.url`. If it is exactly the
  browser's own new tab page, the tab is sent to the overview with
  `chrome.tabs.update`. If the address is not known yet (empty or
  `about:blank`), the first loading `tabs.onUpdated` for that tab decides; only
  tabs seen in `onCreated` are considered, so reloads of tabs that were already
  open are never touched. Tabs opened from links have their own address and are
  ignored. Private (incognito) tabs are never touched: an extension page cannot
  show in a private window when the extension shares its state with normal
  windows.
- The rules are one pure function, `newTabDecision` in
  `src/lib/newtab-redirect.ts`, with the list of new tab addresses: Firefox
  (`about:newtab`, `about:home`), and the Chromium browsers' addresses for tests
  (Chrome `chrome://newtab/` and `chrome://new-tab-page/`, Edge, Vivaldi, Brave,
  Opera). The overview itself never matches, so it cannot loop.
- Trade-offs: the browser's own new tab shows briefly before the overview, and
  the address bar shows the overview's address instead of staying empty.

### Browser test

`npm run build:all && node scripts/verify-newtab.mjs [screenshot-dir]`
(Playwright comes from the repo root) loads the builds in a real Chromium and
checks three things:

1. **Chrome build alone:** the manifest has no `chrome_url_overrides` and no
   `tabs` permission at runtime; a new tab stays the browser's own, also with
   `useAsNewTab: true` forced into storage; a tab with another address is not
   touched; the overview loads as an ordinary page; the popup's **Oversigt**
   button opens it; the settings have no toggle (and, while the companion is
   unpublished, no note about it; the test follows `NEWTAB_COMPANION_AVAILABLE`);
   the manifest has no `web_accessible_resources` and no development id; the
   legacy `newTabEnabled` key is removed from storage.
2. **Chrome build and the companion:** 2.9.0 has no
   `web_accessible_resources` entry for the companion, so the test puts the
   entry (with the companion's development id) into a temporary copy of the
   built manifest, the same way the Firefox copy gets `tabs`. Then a new tab is
   the companion's page with the overview in a frame from the main extension;
   when the main extension is logged in, the frame shows the signed-in overview
   without a second login; the frame runs as the main extension (its id, its
   storage) while the companion page has no storage and no permissions; with the
   main extension missing, or not allowing the companion (as 2.9.0, or with
   another id), the companion shows its message instead.
3. **Firefox build:** loaded in Chromium with a Chrome-style manifest (Firefox
   cannot be started here). The toggle is off by default and a new tab stays the
   browser's own; on, a new tab ends on the overview and another address is not
   touched; off again, the new tab is the browser's own. Without the permission,
   clicking the toggle does not save `useAsNewTab: true`.

Not covered: the browser's permission prompt itself (Playwright cannot answer
it, so the redirect part runs a copy of the Firefox build with `tabs` as a
required permission), and real Firefox, Edge, Vivaldi, Brave and Opera. Only
Chromium (Chrome for Testing) ran end to end.

It uses Playwright `launchPersistentContext` with `--load-extension` and
`--disable-extensions-except` as in
[Playwright's guide](https://playwright.dev/docs/chrome-extensions), with
Chrome's sandbox on (`VERIFY_NO_SANDBOX=1` turns it off on servers that block
user namespaces) and `channel: "chromium"`: without it, headless Playwright
picks `chromium-headless-shell`, which cannot load extensions. Google Chrome
Stable ignores `--load-extension` since Chrome 137, so when no service worker
appears, the test logs it, starts again without `--disable-extensions-except`
and loads the same folders over the browser CDP session
(`Extensions.loadUnpacked`, needs `--enable-unsafe-extension-debugging`). Every
network request is refused (DNS is off) except a fake `validateToken`.

## Connect to your own server

On the sign-in screen, or under Settings → Advanced, choose **Use own server**
(**Brug egen server** in Danish). Enter the public HTTPS address of your instance, for example
`https://tid.example.com`, and select **Connect to server**. The browser asks
for access to that one address only. The extension then checks
`/.well-known/timetrack.json` before it saves the address. The server must
support API version 1.

Switching servers signs you out, clears local account data and restarts the
extension. Reopen it and sign in on the new server. Synchronise pending offline
entries first. Settings such as the theme are kept. Choose **Use TimeTrack
Cloud** to return to the default server.

Access tokens are bound to the origin of the server. API calls and the Electric
stream do not follow redirects with a token. If the permission is missing or
revoked, the call stops; the extension never sends the token to Cloud instead.

Browsers do not tell an invalid certificate apart from other network errors, so
the error text asks you to check both the address and the certificate.

The server side (`CORS_ALLOWED_ORIGINS`, `TRUSTED_ORIGINS`) is described in the
[browser extension docs](../content/docs/en/apps/browser-extension.mdx).
The store-review justification for the optional permissions is in
[STORE_REVIEW.md](STORE_REVIEW.md).

## Development

```bash
npm install              # inside browser-extension/
npm run dev              # Chrome, watch mode
npm run build            # Chrome, production build in dist/
npm run build:firefox    # Firefox build in dist-firefox/
npm run build:companion  # TimeTrack Ny fane (Chrome) in dist-companion/
npm run package:companion # store zip for TimeTrack Ny fane in release/
npm run typecheck
npm run test:build       # after build:all: manifests, entry points, classic content scripts, new tab rules, companion
```

The build uses Vite 8 (Rolldown, minified with Oxc) and TypeScript 7, the same
majors as the web app. The Gmail content script is a separate IIFE build
(`gmailContentScript` in `vite.config.ts`), because content scripts cannot
import shared chunks; `test:build` parses it as a classic script.

Development builds (`--mode development`) also allow HTTP on localhost, loopback
and private IPv4 addresses. The field shows a warning about unencrypted sign-in
and data. The exact address needs the same optional browser permission and
discovery as HTTPS. Public HTTP addresses are rejected, and production builds
require HTTPS. For a local Firefox test, copy `manifest.firefox.json` to
`dist/manifest.json` after the development build.

### Load the extension

Chrome: run `npm run build`, open `chrome://extensions/`, enable Developer mode, choose "Load unpacked" and select `dist/`.

Firefox: run `npm run build:firefox`, open `about:debugging#/runtime/this-firefox`, choose "Load Temporary Add-on" and select `dist-firefox/manifest.json`.

TimeTrack Ny fane (Chrome): run `npm run build:companion` and load `dist-companion/` the same way. It finds the main extension by its published store id, which an unpacked `dist/` does not have (and 2.9.0 does not allow the companion yet), so it shows its "extension missing or too old" message when loaded next to one. To try the two together, run `node scripts/verify-newtab.mjs`: it gives copies of both builds matching ids, adds the `web_accessible_resources` entry to the main copy, and keeps the screenshots.

## Authentication

1. Open your TimeWren web app.
2. Go to Settings, then Integrations, and find the browser extension section.
3. Generate a new token and paste it into the extension popup.

The extension currently only talks to TimeWren Cloud and `localhost`. Pointing it at any server you host yourself depends on the pending "own server URL" change.

## Contributing and security

[CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · Privacy: [PRIVACY_POLICY.md](PRIVACY_POLICY.md)
