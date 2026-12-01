# TimeTrack Ny fane (TimeTrack New Tab)

A tiny Chrome extension that shows the overview of the TimeTrack extension when
you open a new tab. It is a separate Chrome Web Store item from the main
TimeTrack extension, on purpose.

## Why it is a separate extension

The Chrome Web Store policy says "overriding the Chrome New Tab Page through any
means other than the URL Overrides API is not permitted", and an extension that
uses `chrome_url_overrides` must have that as its single purpose. A redirect from
the main extension's background (the way the Firefox build does it) would break
the first rule, and `chrome_url_overrides` in the main extension would make
Chrome treat it as a new tab takeover and disable it when users ask for their own
new tab back. So the main extension never touches new tabs in Chrome, and this
one does only that.

## How it works

`newtab.html` is the extension's `chrome_url_overrides.newtab` page. `newtab.js`
checks that the main extension's overview can be fetched
(`chrome-extension://<main id>/newtab.html`) and then puts it in a full-size
`<iframe>`.

- The frame has the main extension's origin, so it runs as the main extension:
  its storage, its login, its `chrome.*` APIs. There is no second sign-in, and
  this extension never sees the token (it has no `storage` permission and no
  permissions at all).
- The main extension allows it for this extension only, from 2.9.1 (2.9.0 ships
  before this extension has a store id, so it has no such entry):
  `web_accessible_resources: [{ resources: ["newtab.html"], extension_ids: [<this id>] }]`
  in `../manifest.json`.
- This extension's CSP is `default-src 'none'` plus what the page uses: its own
  script, style and icon, and `frame-src` and `connect-src` for the main
  extension only (the fetch above is a `connect-src` request).
- If the fetch fails (main extension not installed, turned off, or too old to
  allow this one), the page shows a short message with a link to the main
  extension. No error pages, no retry loop: the next new tab checks again.
- The address bar stays on the browser's new tab page, because the page is the
  override itself and the overview is in a frame. This was tried against
  `location.replace` and `chrome.tabs.update` to the overview's address: both
  work too, but they change the address bar and need the redirect to run first.

No network calls, no storage, no analytics, no permissions. Strings are in
`_locales` (English is the default, Danish is included).

## Ids

| | Id |
| --- | --- |
| TimeTrack (main, Chrome Web Store) | `omfnfamlmdfaobhcphdfhcnihcllekof` |
| TimeTrack Ny fane | derived from `key` in `manifest.json` (`../scripts/extension-id.mjs`) |

The `key` in `manifest.json` is a public development key. It gives the extension
the same id when it is loaded unpacked, so the main manifest can name it in
`web_accessible_resources`, and `npm run test:build` checks that the two match.
`npm run package:companion` leaves the `key` out of the store zip, because the
store gives a new item its own id. After the first upload (as a draft), take the
id from the Developer Dashboard (and its public key under Package, "View public
key"), put the key in `manifest.json` and the id in `../manifest.json`. The
development id (`../scripts/dev-ids.mjs`) must never be published. `RELEASE.md`
has the whole list, and the order: TimeTrack 2.9.0 ships without any coupling to
this extension, 2.9.1 adds the id (`web_accessible_resources`), and only then is
this extension submitted for review. It needs TimeTrack 2.9.1 or later; the
"missing or too old" page covers anything older.

## Build, test, package

From `browser-extension/`:

```bash
npm run build:companion     # dist-companion/ (load it unpacked)
npm run package:companion   # release/timetrack-newtab-v<version>.zip, no `key`
npm run test:build          # also checks the companion and its zip
node scripts/verify-newtab.mjs   # both extensions in a real Chromium
```

The zip is written by `scripts/companion.mjs` in plain Node (no `zip` binary,
forward slashes only), and checked before it is reported.

## Files

- `manifest.json`: MV3, version 1.0.0, `chrome_url_overrides.newtab` and nothing else
- `newtab.html`, `newtab.css`, `newtab.js`: the page
- `_locales/en`, `_locales/da`: name, description and the "missing" message
- Icons are the main extension's (`../public/icons`), copied at build time
- `PRIVACY_POLICY.md`, and the store text in `../store-assets/STORE_LISTING_NEWTAB.md`

Licensed under the MIT License, like the rest of `browser-extension/`.
