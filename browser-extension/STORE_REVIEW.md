# Optional server access for self-hosting

TimeTrack defaults to TimeTrack Cloud. Users who operate a self-hosted
TimeTrack/TimeWren server can choose “Use own server” (Danish: “Brug egen server”) on the login screen or
under Settings → Advanced.

The manifest declares `https://*/*` and `http://*/*` only under
`optional_host_permissions`. HTTP is accepted only for localhost, loopback and
private IPv4 addresses in development-mode builds, with a visible warning about
unencrypted credentials and data. Production builds accept HTTPS only.
There is no `<all_urls>` permission. Access is requested only when the user
clicks “Connect to server” (Danish: “Forbind til server”), using `chrome.permissions.request` with the exact
selected origin (`https://their-server.example/*`). Existing mandatory Cloud
permissions are unchanged. The optional permission is used to read public
server discovery and to send authenticated time-tracking API requests and
realtime requests to that server. It does not add page-reading content scripts.

Discovery verifies the protocol, compatible API version and same-origin API
URLs before changing the saved server. Tokens are bound to the selected origin,
and authenticated fetches reject redirects. Switching servers removes previous
account data and restarts the extension to discard in-memory caches and live
connections. Offline entries must be synchronised before switching. Users can
switch back to TimeTrack Cloud. The extension revokes the optional host access
when a server is rejected or the user switches away from it, and users can also
revoke it in their browser.

To review, use a test server from the accompanying web repository exposing
`/.well-known/timetrack.json` with API version 1. Select its HTTPS origin, grant
the optional permission, reopen the extension and sign in. The selected host is
shown in Settings → Advanced. Denying the permission or entering an unrelated
HTTPS server leaves the previous server and its credentials unchanged.

# New tab: Chrome has none, Firefox has an opt-in

## Chrome (and other Chromium browsers using the Chrome build)

The extension never changes, redirects or reads new tabs. The manifest has no
`chrome_url_overrides`, no `tabs` permission (not even an optional one) and no
`search` permission, and the build contains none of the redirect code. This is
checked by `npm run test:build` (`scripts/build-output.test.mjs`) and by
`scripts/verify-newtab.mjs`, which loads the build in Chromium and opens new
tabs.

The Chrome Web Store policy allows changing the new tab only through the URL
Overrides API, so that is left to a separate, single-purpose extension,
**TimeTrack Ny fane** (TimeTrack New Tab, `companion-newtab/`), which has no
permissions. It is not published yet, and this version (2.9.0) has no coupling
to it: no `web_accessible_resources`, and no mention of it in the settings.

A later version (2.9.1) will do two things for it, once it has a store id:

- `web_accessible_resources` will let that one extension id (and no web page:
  there is no `matches`) load `newtab.html`, the overview, in a frame. The
  overview is the same page the toolbar popup's **Oversigt** button opens in a
  tab.
- The settings will show a note with a link to that extension, where the Firefox
  build has the toggle.

## Firefox: optional `tabs` permission

Firefox users can turn on **Use TimeTrack as new tab** (Danish: **Brug TimeTrack
som ny fane**) under Settings in the popup or on the overview page. It is off by
default, and it is the only reason for the permission:

- `tabs` is under `optional_permissions` only. Nothing is requested at
  installation or on update, and users who never turn the setting on are never
  asked.
- It is requested with `permissions.request` straight from the click on the
  setting. If the user declines, the setting stays off.
- The extension reads the address of a tab only when a new tab is created
  (`tabs.onCreated`, and the first `tabs.onUpdated` of a tab created without an
  address). If the address is exactly the browser's own new tab page
  (`about:newtab`, `about:home`), the tab is sent to the extension's overview with
  `tabs.update`. Any other address is ignored the moment it is seen, never
  stored and never sent anywhere. Private windows are never touched.
- Turning the setting off removes the permission again with `permissions.remove`.

To review, install the Firefox build, open **Settings** in the popup and turn on
**Use TimeTrack as new tab**. Firefox asks for access to the tabs. Granting it
makes a new tab (Ctrl+T) show the overview after a brief look at Firefox's own
page; declining leaves the setting off and new tabs unchanged.
