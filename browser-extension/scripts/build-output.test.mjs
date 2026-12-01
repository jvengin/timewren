import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { Script } from "node:vm";
import { devIdProblems } from "./check-release-ids.mjs";
import {
  buildCompanion,
  COMPANION_LOCALES,
  companionPaths,
  packageCompanion,
  readZipEntry,
  zipEntryNames,
} from "./companion.mjs";
import { DEV_COMPANION_ID } from "./dev-ids.mjs";
import { extensionIdFromKey } from "./extension-id.mjs";

const readJson = async (path) =>
  JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));

// The published store item of the main extension (RELEASE.md). The companion
// "TimeTrack Ny fane" shows its overview, so it needs this id.
const MAIN_EXTENSION_ID = "omfnfamlmdfaobhcphdfhcnihcllekof";

const companionDist = pathToFileURL(`${companionPaths.dist}/`);
const companionManifest = await readJson("../companion-newtab/manifest.json");
const COMPANION_ID = extensionIdFromKey(companionManifest.key);

// Code that only exists for "Use TimeTrack as new tab" (the redirect in
// src/background/newtabRedirect.ts and the browser new tab addresses in
// src/lib/newtab-redirect.ts).
const REDIRECT_CODE = [
  "about:newtab",
  "chrome://newtab",
  "chrome://new-tab-page",
  "vivaldi://startpage",
  "tabs.onCreated",
];

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const url = new URL(entry.name, dir);
    if (entry.isDirectory()) yield* walk(new URL(`${entry.name}/`, dir));
    else yield url;
  }
}

/** Every file of any kind (manifest, pages, scripts, styles) with one of the strings. */
async function filesContainingAnywhere(dir, needles) {
  const hits = [];
  for await (const url of walk(dir)) {
    if (/\.(png|woff2?|ico)$/.test(url.pathname)) continue;
    const text = await readFile(url, "utf8");
    const found = needles.filter((needle) => text.includes(needle));
    if (found.length > 0)
      hits.push(`${url.pathname.split("/").pop()}: ${found}`);
  }
  return hits;
}

/** Every file in the build that contains one of the given strings. */
async function filesContaining(dir, needles) {
  const hits = [];
  for await (const url of walk(dir)) {
    if (!url.pathname.endsWith(".js")) continue;
    const code = await readFile(url, "utf8");
    const found = needles.filter((needle) => code.includes(needle));
    if (found.length > 0)
      hits.push(`${url.pathname.split("/").pop()}: ${found}`);
  }
  return hits;
}

for (const [output, source, browser] of [
  ["dist", "manifest.json", "chrome"],
  ["dist-firefox", "manifest.firefox.json", "firefox"],
]) {
  test(`${output} contains the extension entry points`, async () => {
    const root = new URL(`../${output}/`, import.meta.url);
    const read = (file) => readFile(new URL(file, root), "utf8");
    const manifest = JSON.parse(await read("manifest.json"));
    assert.deepEqual(manifest, await readJson(`../${source}`));

    for (const file of [
      manifest.action.default_popup,
      "newtab.html",
      ...(manifest.background.scripts ?? [manifest.background.service_worker]),
      `_locales/${manifest.default_locale}/messages.json`,
    ]) {
      assert.ok(await read(file), `${file} is empty`);
    }

    // The HTML pages must point at scripts that were built.
    for (const page of [manifest.action.default_popup, "newtab.html"]) {
      const html = await read(page);
      const scripts = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)];
      assert.ok(scripts.length > 0, `${page} loads no script`);
      for (const [, src] of scripts) {
        const file = new URL(src, new URL(page, root)).href.slice(
          root.href.length,
        );
        assert.ok(await read(file), `${file} (from ${page}) is empty`);
      }
    }

    // The background script is an ES module: every relative import (and the
    // imports of those chunks) must exist, or the service worker dies on load.
    const seen = new Set();
    const pending = [
      ...(manifest.background.scripts ?? [manifest.background.service_worker]),
    ];
    while (pending.length > 0) {
      const file = pending.pop();
      if (seen.has(file)) continue;
      seen.add(file);
      const code = await read(file).catch(() => {
        assert.fail(`${file} is imported but missing`);
      });
      for (const [, spec] of code.matchAll(
        /(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+)["']/g,
      )) {
        pending.push(
          new URL(spec, new URL(file, root)).href.slice(root.href.length),
        );
      }
    }
    assert.ok(seen.size > 1, "background script imports no chunks");

    for (const { js } of manifest.content_scripts) {
      for (const file of js) {
        const code = await read(file);
        assert.ok(code, `${file} is empty`);
        // Content scripts are loaded as classic scripts, so ESM syntax fails.
        new Script(code, { filename: file });
      }
    }
  });

  // Neither build overrides the browser's new tab or asks for "search".
  // Chrome Web Store only allows `chrome_url_overrides` for that, and then it
  // must be the extension's single purpose: that is the companion extension
  // "TimeTrack Ny fane" (companion-newtab/), not this one.
  test(`${output} does not override the new tab`, async () => {
    const manifest = await readJson(`../${output}/manifest.json`);
    assert.equal(manifest.chrome_url_overrides, undefined);
    assert.ok(!manifest.permissions.includes("search"));
    assert.ok(!manifest.permissions.includes("tabs"));
  });

  if (browser === "chrome") {
    test("the Chrome build never touches new tabs", async () => {
      const manifest = await readJson("../dist/manifest.json");
      // No `tabs`, not even as an optional permission: nothing asks the user
      assert.equal(manifest.optional_permissions, undefined);
      assert.ok(
        !JSON.stringify(manifest).includes('"tabs"'),
        "manifest mentions the tabs permission",
      );
      // No redirect code (Firefox only): neither the listeners nor the list of
      // browser new tab addresses
      assert.deepEqual(
        await filesContaining(
          new URL("../dist/", import.meta.url),
          REDIRECT_CODE,
        ),
        [],
        "the Chrome build contains the new tab redirect",
      );
    });

    // The overview is shown on new tabs by the companion extension, inside a
    // frame. Chrome only lets it open newtab.html if this manifest allows
    // exactly that extension to. 2.9.0 ships before the companion has a store
    // id, so it has no such entry; a later version names the store's id
    // (RELEASE.md). The development id must never be in what is published.
    test("the Chrome build does not contain the development companion id", async () => {
      const dist = new URL("../dist/", import.meta.url);
      assert.deepEqual(
        await filesContainingAnywhere(dist, [DEV_COMPANION_ID]),
        [],
        "the development id of the companion is in the Chrome build",
      );
      const manifest = await readJson("../dist/manifest.json");
      assert.deepEqual(devIdProblems(manifest), []);
      const war = manifest.web_accessible_resources;
      if (war !== undefined) {
        assert.deepEqual(war, [
          { resources: ["newtab.html"], extension_ids: [COMPANION_ID] },
        ]);
        assert.notEqual(COMPANION_ID, DEV_COMPANION_ID);
      }
    });
  } else {
    test("the Firefox build has the opt-in new tab", async () => {
      const manifest = await readJson("../dist-firefox/manifest.json");
      // Mozilla allows an opt-in: the user turns it on and the browser asks for
      // access to the tabs, so `tabs` is optional and never required
      assert.deepEqual(manifest.optional_permissions, ["tabs"]);
      assert.equal(manifest.web_accessible_resources, undefined);
      const dir = new URL("../dist-firefox/", import.meta.url);
      const hits = await filesContaining(dir, REDIRECT_CODE);
      for (const needle of ["about:newtab", "tabs.onCreated"]) {
        assert.ok(
          hits.some((hit) => hit.includes(needle)),
          `the Firefox build is missing the new tab redirect (${needle})`,
        );
      }
      // The toggle is in the settings
      const strings = await filesContaining(dir, ["useAsNewTab"]);
      assert.ok(strings.length > 0, "the Firefox build has no new tab setting");
    });
  }
}

test("the companion's id is the one the Chrome manifest allows", () => {
  // companion-newtab/manifest.json has a `key` for the id (scripts/extension-id.mjs).
  // After the store has given the companion its own id, put the store's public
  // key in there and the id in manifest.json (web_accessible_resources).
  assert.match(COMPANION_ID, /^[a-p]{32}$/);
  assert.notEqual(COMPANION_ID, MAIN_EXTENSION_ID);
});

test("the release guard stops the development companion id", async () => {
  assert.match(DEV_COMPANION_ID, /^[a-p]{32}$/);
  // Nothing to publish, or a store id: fine
  assert.deepEqual(devIdProblems({}), []);
  assert.deepEqual(
    devIdProblems({
      web_accessible_resources: [
        {
          resources: ["newtab.html"],
          extension_ids: ["a".repeat(32)],
        },
      ],
    }),
    [],
  );
  // The development id, alone or among others: an error that says what to do
  for (const ids of [[DEV_COMPANION_ID], ["a".repeat(32), DEV_COMPANION_ID]]) {
    const problems = devIdProblems({
      web_accessible_resources: [
        { resources: ["newtab.html"], extension_ids: ids },
      ],
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /web_accessible_resources/);
    assert.match(problems[0], /RELEASE\.md/);
  }
  // The script that extension-publish.yml runs agrees on the real manifest
  const { spawnSync } = await import("node:child_process");
  const run = spawnSync(
    process.execPath,
    [new URL("./check-release-ids.mjs", import.meta.url).pathname],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
});

test("dist-companion is the new tab extension and nothing else", async () => {
  buildCompanion();
  const read = (file) => readFile(new URL(file, companionDist), "utf8");
  const manifest = JSON.parse(await read("manifest.json"));

  // Its single purpose is the new tab override; no permissions of its own, no
  // background, no content scripts, no host access
  assert.deepEqual(manifest.chrome_url_overrides, { newtab: "newtab.html" });
  for (const field of [
    "permissions",
    "optional_permissions",
    "host_permissions",
    "optional_host_permissions",
    "background",
    "content_scripts",
    "externally_connectable",
    "web_accessible_resources",
    "action",
  ]) {
    assert.equal(manifest[field], undefined, `${field} must not be set`);
  }
  assert.equal(manifest.version, "1.0.0");
  // English is the default, so no language ever falls back to Danish
  assert.equal(manifest.default_locale, "en");

  // It frames the main extension's overview (and checks that it is there), and
  // nothing else is allowed: default-src 'none' plus exactly what the page uses
  const csp = Object.fromEntries(
    manifest.content_security_policy.extension_pages
      .split(";")
      .map((part) => part.trim().split(/\s+/))
      .filter((parts) => parts[0])
      .map(([directive, ...sources]) => [directive, sources]),
  );
  assert.deepEqual(csp, {
    "default-src": ["'none'"],
    "script-src": ["'self'"],
    "style-src": ["'self'"],
    "img-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'none'"],
    "frame-src": [`chrome-extension://${MAIN_EXTENSION_ID}`],
    "connect-src": [`chrome-extension://${MAIN_EXTENSION_ID}`],
  });
  const script = await read("newtab.js");
  assert.ok(script.includes(`"${MAIN_EXTENSION_ID}"`));
  assert.ok(!/https?:\/\//.test(script), "the page calls no server");
  assert.ok(
    !/\b(XMLHttpRequest|WebSocket|sendBeacon|localStorage)\b/.test(script),
  );
  assert.ok(!/chrome\.(storage|tabs|runtime\.sendMessage)/.test(script));

  // The page loads the script and stylesheet it ships with
  const html = await read("newtab.html");
  for (const file of ["newtab.js", "newtab.css"]) {
    assert.ok(html.includes(file), `newtab.html does not use ${file}`);
    assert.ok(await read(file), `${file} is empty`);
  }
  new Script(script, { filename: "newtab.js" });

  for (const size of [16, 32, 48, 128]) {
    assert.equal(manifest.icons[size], `icons/icon-${size}.png`);
    assert.ok(
      await read(manifest.icons[size]).catch(() => null),
      `icon ${size}`,
    );
  }

  // Every message the page and the manifest use exists in both languages
  const messages = {};
  for (const locale of COMPANION_LOCALES) {
    messages[locale] = JSON.parse(
      await read(`_locales/${locale}/messages.json`),
    );
  }
  const used = [
    ...[...html.matchAll(/data-i18n="(\w+)"/g)].map((m) => m[1]),
    ...[...script.matchAll(/getMessage\("(\w+)"\)/g)].map((m) => m[1]),
    ...[...JSON.stringify(manifest).matchAll(/__MSG_(\w+)__/g)].map(
      (m) => m[1],
    ),
  ];
  assert.ok(used.length >= 6);
  for (const locale of COMPANION_LOCALES) {
    for (const name of used) {
      assert.ok(
        messages[locale][name]?.message,
        `_locales/${locale} has no message "${name}"`,
      );
    }
  }
  assert.ok(
    messages.da.extDescription.message.length <= 132,
    "extDescription is over the store's 132 characters",
  );
  assert.ok(messages.en.extDescription.message.length <= 132);
  // The "missing" message also covers a TimeTrack extension that is too old:
  // 2.9.0 has no web_accessible_resources entry for this extension, so the
  // first version that works with it is 2.9.1 (RELEASE.md)
  for (const locale of COMPANION_LOCALES) {
    assert.match(messages[locale].missingText.message, /2\.9\.1/);
    assert.match(
      messages[locale].missingTitle.message.toLowerCase(),
      /gammel|too old/,
    );
  }
});

test("the companion zip is store-ready", async () => {
  buildCompanion();
  const zipPath = packageCompanion({
    outDir: mkdtempSync(join(tmpdir(), "companion-zip-")),
  });
  const zip = readFileSync(zipPath);
  const names = zipEntryNames(zip);
  assert.ok(
    names.includes("manifest.json"),
    "manifest.json is not at the root",
  );
  assert.ok(names.every((name) => !name.includes("\\")));
  // The `key` only gives the id outside the store; the store gives its own
  const manifest = JSON.parse(
    readZipEntry(zip, "manifest.json").toString("utf8"),
  );
  assert.equal("key" in manifest, false);
  assert.equal(manifest.version, "1.0.0");
  assert.equal(
    readZipEntry(zip, "newtab.js").toString("utf8"),
    await readFile(new URL("newtab.js", companionDist), "utf8"),
  );
});
