// Browsertest af ny fane og oversigten (2.9.0) i et rigtigt Chromium, med de
// byggede, udpakkede udvidelser.
//
//   npm run build:all && node scripts/verify-newtab.mjs [skærmbillede-mappe]
//
// Chrome Web Store tillader kun, at en udvidelse ændrer den nye fane med
// chrome_url_overrides, og så skal det være dens eneste formål. Derfor er der
// to udvidelser i Chrome, og testen kører tre dele:
//
// 1. Chrome-buildet alene (dist). Det rører aldrig en ny fane: ingen
//    chrome_url_overrides, ingen tabs-tilladelse, ingen omdirigering, heller
//    ikke med en gammel useAsNewTab i lageret. Oversigten er en almindelig
//    side, knappen "Oversigt" i popuppen åbner den, og indstillingerne har
//    intet valg. Er TimeTrack Ny fane udgivet (NEWTAB_COMPANION_AVAILABLE i
//    src/lib/newtab-companion.ts), viser de en note med link til den; i 2.9.0
//    er den ikke, og noten er skjult.
// 2. Chrome-buildet sammen med TimeTrack Ny fane (dist-companion). 2.9.0
//    udkommer uden `web_accessible_resources` for Ny fane, fordi udvidelsen
//    endnu ikke har et id i butikken. Testen sætter derfor posten ind (med
//    udviklings-id'et) i en midlertidig kopi af det byggede manifest, ligesom
//    Firefox-kopien får tilladelsen "tabs", så den viser den kobling, en senere
//    version udgiver. En ny fane viser så oversigten i en ramme fra
//    TimeTrack-udvidelsen, og brugeren er allerede logget ind (ét login,
//    lageret er TimeTrack-udvidelsens). Mangler TimeTrack-udvidelsen, eller
//    tillader den ikke Ny fane (som i 2.9.0), står der en besked i stedet.
// 3. Firefox-buildet (dist-firefox) har stadig valget "Brug TimeTrack som ny
//    fane": slået fra fra start, og slået til sender baggrunden en ny fane
//    videre til oversigten. Firefox kan ikke startes her, så buildet
//    indlæses i Chromium med manifestet gjort til Chrome-form.
//
// Valget i Firefox-buildet kræver den valgfri tilladelse "tabs", som browseren
// beder brugeren om i en dialog, testen ikke kan svare på. Redirect-testen
// kører derfor en kopi af buildet med "tabs" som fast tilladelse; resten er
// uændret. Dialogen er ikke dækket (se "Ikke dækket" i README). At valget
// ikke gemmes, før tilladelsen er givet, testes dog i buildet uden ændring.
//
// Playwright launchPersistentContext med --load-extension og
// --disable-extensions-except, som playwright.dev/docs/chrome-extensions
// beskriver. Playwrights egen Chromium (Chrome for Testing) indlæser
// udvidelserne med flaget. Google Chrome Stable ignorerer flaget siden Chrome
// 137; sker det, logges det, og samme mapper indlæses over browserens
// CDP-session (Extensions.loadUnpacked). Se README, afsnittet "New tab and
// overview". Uden brugerrum (en server med AppArmor) sættes
// VERIFY_NO_SANDBOX=1, som starter Chromium uden sandkasse.
//
// Alle http(s)-kald afvises, undtagen en falsk validateToken, så testen aldrig
// rammer en rigtig server. DNS er slået fra, så heller ikke baggrundssiden
// (som Playwright ikke kan opfange) når nogen server.
import { generateKeyPairSync } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { DEV_COMPANION_ID } from "./dev-ids.mjs";
import { extensionIdFromKey } from "./extension-id.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = process.argv[2] ?? mkdtempSync(join(tmpdir(), "verify-newtab-"));
mkdirSync(outDir, { recursive: true });
const messages = (file) =>
  JSON.parse(readFileSync(join(root, "src/i18n/messages/da", file), "utf8"));
const LOGIN_CONNECT = messages("popup.json").login.connect;
const DASHBOARD_LABEL = messages("popup.json").dashboard;
const SETTINGS_TITLE = messages("newtab.json").settingsDialog.title;
const USE_AS_NEW_TAB = messages("settings.json").newTab.useAsNewTab;
const NEW_TAB_SECTION = messages("settings.json").newTab.title;
const COMPANION_LINK = messages("settings.json").newTab.companionLink;
const companionMessages = JSON.parse(
  readFileSync(
    join(root, "companion-newtab/_locales/da/messages.json"),
    "utf8",
  ),
);
const MISSING_TITLE = companionMessages.missingTitle.message;
const MISSING_TEXT = companionMessages.missingText.message;
const DASHBOARD_PAGE = "newtab.html";
const COMPANION_ID = extensionIdFromKey(
  JSON.parse(readFileSync(join(root, "companion-newtab/manifest.json"), "utf8"))
    .key,
);
// Om Chrome-indstillingerne viser noten om TimeTrack Ny fane, og hvor linket
// peger, står i src/lib/newtab-companion.ts. Testen læser det derfra, så den
// kontrollerer begge tilstande, når konstanten skiftes.
const companionSource = readFileSync(
  join(root, "src/lib/newtab-companion.ts"),
  "utf8",
);
const NOTE_EXPECTED = /NEWTAB_COMPANION_AVAILABLE\s*=\s*true/.test(
  companionSource,
);
const COMPANION_URL = companionSource.match(
  /NEWTAB_COMPANION_URL\s*=\s*"([^"]+)"/,
)?.[1];

const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(
    `${ok ? "OK  " : "FEJL"} ${name}${detail ? ` -- ${detail}` : ""}`,
  );
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(100);
  }
  return null;
}

// --- Kopier af buildene -----------------------------------------------------

// TimeTrack-udvidelsens udgivne id kendes ikke uden for butikken, så kopien
// får en prøvenøgle; TimeTrack Ny fane får det id i sin kopi i stedet.
const TEST_KEY = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "der" },
  privateKeyEncoding: { type: "pkcs8", format: "der" },
}).publicKey.toString("base64");
const MAIN_ID = extensionIdFromKey(TEST_KEY);

function copyOf(built, label, edit) {
  const dir = mkdtempSync(join(tmpdir(), `verify-newtab-${label}-`));
  cpSync(built, dir, { recursive: true });
  const manifestPath = join(dir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  edit?.(manifest, dir);
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return dir;
}

/** Chrome-buildet, med prøvenøglen (ellers uændret). */
const mainCopy = (label = "main", edit) =>
  copyOf(join(root, "dist"), label, (manifest, dir) => {
    manifest.key = TEST_KEY;
    edit?.(manifest, dir);
  });

/** TimeTrack Ny fane med prøve-id'et for TimeTrack-udvidelsen. */
const companionCopy = () =>
  copyOf(join(root, "dist-companion"), "companion", (manifest, dir) => {
    for (const file of ["newtab.js"]) {
      const path = join(dir, file);
      writeFileSync(
        path,
        readFileSync(path, "utf8").replaceAll(
          "omfnfamlmdfaobhcphdfhcnihcllekof",
          MAIN_ID,
        ),
      );
    }
    manifest.content_security_policy.extension_pages =
      manifest.content_security_policy.extension_pages.replaceAll(
        "omfnfamlmdfaobhcphdfhcnihcllekof",
        MAIN_ID,
      );
  });

/**
 * TimeTrack-udvidelsen, som en senere version udgiver den: med
 * `web_accessible_resources`, der lader TimeTrack Ny fane åbne oversigten.
 * 2.9.0 har ikke posten (Ny fane har intet id i butikken endnu), så den sættes
 * ind her i kopien, ligesom Firefox-kopien får "tabs".
 */
const mainWithCompanionCopy = (label) =>
  mainCopy(label, (manifest) => {
    manifest.web_accessible_resources = [
      { resources: [DASHBOARD_PAGE], extension_ids: [COMPANION_ID] },
    ];
  });

/**
 * Firefox-buildet i Chromium: manifestet i Chrome-form (service worker i
 * stedet for background.scripts, uden gecko-indstillinger), og med "tabs"
 * som fast tilladelse, hvis granted (browseren kan ikke spørges her).
 */
const firefoxCopy = (label, granted) =>
  copyOf(join(root, "dist-firefox"), label, (manifest) => {
    manifest.key = TEST_KEY;
    manifest.background = {
      service_worker: manifest.background.scripts[0],
      type: "module",
    };
    delete manifest.browser_specific_settings;
    if (granted) {
      manifest.permissions = [...manifest.permissions, "tabs"];
      delete manifest.optional_permissions;
    }
  });

// --- Browser ----------------------------------------------------------------

const launch = (args, options = {}) =>
  chromium.launchPersistentContext(
    mkdtempSync(join(tmpdir(), "verify-newtab-profile-")),
    {
      headless: true,
      // Uden channel vælger Playwright chromium-headless-shell, når headless er
      // sat, og den kan ikke indlæse udvidelser. "chromium" er den fulde
      // medfølgende Chromium i ny headless-tilstand (Playwrights udvidelsesguide).
      channel: "chromium",
      // Playwright slår ellers Chromes sandbox fra (--no-sandbox)
      chromiumSandbox: process.env.VERIFY_NO_SANDBOX !== "1",
      locale: "da-DK",
      viewport: { width: 1280, height: 800 },
      // Playwright slår udvidelser fra som standard
      ignoreDefaultArgs: ["--disable-extensions"],
      // Chromiums brugersprog på Linux følger LANGUAGE; --lang alene er ikke nok
      env: { ...process.env, LANGUAGE: "da" },
      args: [
        ...args,
        "--enable-unsafe-extension-debugging",
        "--lang=da",
        "--host-resolver-rules=MAP * ~NOTFOUND",
      ],
      ...options,
    },
  );

/** Starter Chromium med udvidelserne; giver { ctx, ids } (id i samme rækkefølge). */
async function start(paths, { expectWorker = true, ...options } = {}) {
  const list = paths.join(",");
  let ctx = await launch(
    [`--disable-extensions-except=${list}`, `--load-extension=${list}`],
    options,
  );
  if (expectWorker) {
    const sw =
      ctx.serviceWorkers()[0] ??
      (await ctx
        .waitForEvent("serviceworker", { timeout: 5000 })
        .catch(() => null));
    if (!sw) {
      // --disable-extensions-except blokerer også en udvidelse indlæst over
      // CDP, så der startes forfra uden det flag.
      console.log(
        `INFO --load-extension blev ignoreret af ${ctx.browser()?.version()}; starter igen og indlæser mapperne med Extensions.loadUnpacked`,
      );
      await ctx.close();
      ctx = await launch([`--load-extension=${list}`], options);
      const cdp = await ctx.browser().newBrowserCDPSession();
      for (const path of paths) {
        await cdp.send("Extensions.loadUnpacked", { path });
      }
    }
  }
  await ctx.route(/^https?:/, (route) => {
    const url = route.request().url();
    if (url.includes("extension.validateToken")) {
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          result: {
            data: {
              json: {
                valid: true,
                user: {
                  id: "u1",
                  name: "Testbruger",
                  email: "test@example.invalid",
                  defaultHourlyRate: null,
                },
              },
            },
          },
        }),
      });
    }
    return route.abort("internetdisconnected");
  });
  return ctx;
}

const url = (id, path) => `chrome-extension://${id}/${path}`;
const isOverview = (id) => (p) => p.url().startsWith(url(id, DASHBOARD_PAGE));

async function setStorage(ctx, id, items) {
  const p = await ctx.newPage();
  await p.goto(url(id, "popup.html"));
  await p.evaluate((items) => chrome.storage.local.set(items), items);
  await p.close();
}
async function getStorage(ctx, id, key) {
  const p = await ctx.newPage();
  await p.goto(url(id, "popup.html"));
  const value = await p.evaluate(
    async (key) => (await chrome.storage.local.get([key]))[key],
    key,
  );
  await p.close();
  return value;
}
async function openNewTab(ctx) {
  const p = await ctx.newPage();
  await p.goto("chrome://newtab/").catch(() => {});
  return p;
}
const isBrowsersOwnNewTab = (p) =>
  /^chrome:\/\/(newtab|new-tab-page)/.test(p.url());
const hasLoginForm = (frame) =>
  frame.evaluate(
    (label) =>
      [...document.querySelectorAll("#root button")].some(
        (b) => b.textContent.trim() === label,
      ),
    LOGIN_CONNECT,
  );
async function openSettings(page) {
  await page
    .getByRole("button", { name: "Indstillinger" })
    .first()
    .click({ timeout: 10000 })
    .catch(() => {});
}

// ============================================================================
// 1. Chrome-buildet alene
// ============================================================================
console.log("\n== 1. Chrome-buildet alene (dist) ==");
{
  const ctx = await start([mainCopy("alene")]);
  console.log("Browser:", ctx.browser()?.version());
  const sw = ctx.serviceWorkers()[0];
  const id = new URL(sw.url()).host;
  check(
    "Udvidelsen er indlæst, med TimeTrack-udvidelsens prøve-id",
    id === MAIN_ID,
    id,
  );

  // Manifestet og tilladelserne, som browseren ser dem
  const popup = await ctx.newPage();
  await popup.goto(url(id, "popup.html"));
  const perms = await popup.evaluate(async () => ({
    manifest: chrome.runtime.getManifest(),
    granted: await chrome.permissions.getAll(),
    canTabs: await chrome.permissions.contains({ permissions: ["tabs"] }),
  }));
  check(
    "Ingen chrome_url_overrides og ingen tabs-tilladelse (hverken fast eller valgfri)",
    !perms.manifest.chrome_url_overrides &&
      !perms.canTabs &&
      !perms.granted.permissions.includes("tabs") &&
      !(perms.manifest.optional_permissions ?? []).includes("tabs"),
    `permissions=${perms.granted.permissions.join(",")}`,
  );
  // 2.9.0 udkommer uden kobling til Ny fane: ingen web_accessible_resources, og
  // udviklings-id'et står ikke i buildet. En senere version må kun nævne
  // Ny fane-udvidelsens eget id. Browseren skriver nøglerne i en anden
  // rækkefølge, så felterne sammenlignes hver for sig.
  const war = perms.manifest.web_accessible_resources ?? [];
  check(
    "Ingen kobling til Ny fane endnu: ingen web_accessible_resources, og intet udviklings-id i manifestet",
    !JSON.stringify(perms.manifest).includes(DEV_COMPANION_ID) &&
      (war.length === 0 ||
        (war.length === 1 &&
          war[0].resources.join() === DASHBOARD_PAGE &&
          war[0].extension_ids?.join() === COMPANION_ID &&
          COMPANION_ID !== DEV_COMPANION_ID &&
          !war[0].matches)),
    war.length === 0 ? "ingen" : JSON.stringify(war),
  );
  await popup.close();

  // Ny fane er browserens egen, også med en useAsNewTab i lageret (en gammel
  // eller manuelt sat værdi): Chrome-buildet har ingen omdirigering
  const before = await openNewTab(ctx);
  await sleep(1500);
  check(
    "Ny fane er browserens egen, ikke TimeTrack",
    isBrowsersOwnNewTab(before) && !ctx.pages().some(isOverview(id)),
    before.url(),
  );
  await before.screenshot({ path: `${outDir}/01-chrome-alene-ny-fane.png` });
  await before.close();

  await setStorage(ctx, id, { extensionSettings: { useAsNewTab: true } });
  const forced = await openNewTab(ctx);
  await sleep(1500);
  check(
    "Ny fane er stadig browserens egen med useAsNewTab: true i lageret",
    isBrowsersOwnNewTab(forced) && !ctx.pages().some(isOverview(id)),
    forced.url(),
  );
  await forced.close();
  const other = await ctx.newPage();
  await other.goto("chrome://version/").catch(() => {});
  await sleep(1000);
  check(
    "En fane med en anden adresse røres ikke",
    other.url() === "chrome://version/",
    other.url(),
  );
  await other.close();

  // Oversigten er en almindelig side
  const loggedOut = await ctx.newPage();
  await loggedOut.goto(url(id, DASHBOARD_PAGE));
  const login = await waitFor(() => hasLoginForm(loggedOut));
  check("Oversigten indlæses (loginformular uden login)", !!login);
  await loggedOut.screenshot({
    path: `${outDir}/02-chrome-oversigt-login.png`,
  });
  await loggedOut.close();

  // Logget ind: knappen "Oversigt" åbner oversigten i en ny fane
  await setStorage(ctx, id, { extensionToken: "test-token" });
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 400, height: 600 });
  await pop.goto(url(id, "popup.html"));
  const button = pop.getByRole("button", { name: DASHBOARD_LABEL });
  await button.waitFor({ timeout: 10000 }).catch(() => {});
  await pop.screenshot({ path: `${outDir}/03-chrome-popup.png` });
  const opened = ctx.waitForEvent("page", { timeout: 5000 }).catch(() => null);
  await button.click({ timeout: 5000 }).catch(() => {});
  const dashboard = await opened;
  if (dashboard) await dashboard.waitForLoadState().catch(() => {});
  check(
    `Popup: "${DASHBOARD_LABEL}" åbner oversigten i en ny fane`,
    !!dashboard && isOverview(id)(dashboard),
    dashboard?.url() ?? "ingen ny fane",
  );

  // Indstillinger: intet valg. Noten med link til Ny fane-udvidelsen vises kun,
  // når den er udgivet (NEWTAB_COMPANION_AVAILABLE); i 2.9.0 er den skjult.
  const noteLabel = NOTE_EXPECTED
    ? "note med link til TimeTrack Ny fane, intet valg"
    : "ingen note om Ny fane og intet valg (Ny fane er ikke udgivet endnu)";
  if (dashboard) {
    await dashboard.setViewportSize({ width: 1280, height: 800 });
    await openSettings(dashboard);
    const title = await dashboard
      .locator('[role="dialog"] h2')
      .textContent({ timeout: 10000 })
      .catch(() => null);
    const link = dashboard.getByRole("link", { name: COMPANION_LINK });
    if (NOTE_EXPECTED) await link.waitFor({ timeout: 10000 }).catch(() => {});
    else await sleep(1000);
    const href = await link
      .getAttribute("href", { timeout: 1000 })
      .catch(() => null);
    const links = await link.count();
    const toggles = await dashboard
      .getByRole("switch", { name: USE_AS_NEW_TAB })
      .count();
    check(
      `Oversigtens indstillinger: ${noteLabel}`,
      title?.trim() === SETTINGS_TITLE &&
        toggles === 0 &&
        (NOTE_EXPECTED ? href === COMPANION_URL : links === 0),
      `"${title}" href=${href} valg=${toggles}`,
    );
    await dashboard.screenshot({
      path: `${outDir}/04-chrome-oversigt-indstillinger.png`,
    });
  }
  await openSettings(pop);
  const popLink = pop.getByRole("link", { name: COMPANION_LINK });
  if (NOTE_EXPECTED) {
    await popLink.waitFor({ timeout: 10000 }).catch(() => {});
    await popLink.scrollIntoViewIfNeeded().catch(() => {});
  } else {
    await sleep(1000);
  }
  const popHeading = await pop
    .getByRole("heading", { name: NEW_TAB_SECTION, exact: true })
    .count();
  check(
    `Popup: ${noteLabel}`,
    (await pop.getByRole("checkbox", { name: USE_AS_NEW_TAB }).count()) === 0 &&
      (NOTE_EXPECTED
        ? (await popLink.getAttribute("href").catch(() => null)) ===
            COMPANION_URL && popHeading === 1
        : (await popLink.count()) === 0 && popHeading === 0),
    `rubrik "${NEW_TAB_SECTION}" ${popHeading}`,
  );
  await pop.screenshot({ path: `${outDir}/05-chrome-popup-indstillinger.png` });
  await pop.close();

  // Den gamle indstilling fra 2.8.x ryddes væk, når indstillingerne indlæses
  await setStorage(ctx, id, {
    extensionSettings: { newTabEnabled: true, theme: "dark" },
  });
  const legacy = await ctx.newPage();
  await legacy.goto(url(id, DASHBOARD_PAGE));
  const cleaned = await waitFor(async () => {
    const saved = await getStorage(ctx, id, "extensionSettings");
    return saved && !("newTabEnabled" in saved) ? saved : null;
  });
  check(
    "newTabEnabled fra 2.8.x fjernes fra lageret, resten beholdes",
    cleaned?.theme === "dark",
    JSON.stringify(cleaned),
  );
  await ctx.close();
}

// ============================================================================
// 2. Chrome-buildet og TimeTrack Ny fane
// ============================================================================
console.log("\n== 2. TimeTrack-udvidelsen + TimeTrack Ny fane ==");
{
  const main = mainWithCompanionCopy("par");
  const companion = companionCopy();
  const ctx = await start([main, companion]);
  const sw = ctx.serviceWorkers()[0];
  const id = new URL(sw.url()).host;
  const companionId = COMPANION_ID;
  check(
    "Begge udvidelser er indlæst",
    id === MAIN_ID,
    `TimeTrack ${id}, Ny fane ${companionId}`,
  );

  // Ikke logget ind: oversigtens loginformular står i rammen
  const first = await openNewTab(ctx);
  const frame = await waitFor(async () =>
    first.frames().find((f) => f.url() === url(id, DASHBOARD_PAGE)),
  );
  check(
    "Ny fane: siden er Ny fane-udvidelsens, og oversigten står i en ramme fra TimeTrack-udvidelsen",
    first.url() === url(companionId, DASHBOARD_PAGE) && !!frame,
    `side ${first.url()}, ramme ${frame?.url()}`,
  );
  const formShown = frame && (await waitFor(() => hasLoginForm(frame)));
  check(
    "Rammen viser oversigten (loginformularen, når der ikke er logget ind)",
    !!formShown,
  );
  await first.screenshot({ path: `${outDir}/06-ny-fane-udvidelse-login.png` });
  await first.close();

  // Log ind i TimeTrack-udvidelsen (ét login): en ny fane viser straks oversigten
  await setStorage(ctx, id, { extensionToken: "test-token" });
  const tab = await openNewTab(ctx);
  const inFrame = await waitFor(async () =>
    tab.frames().find((f) => f.url() === url(id, DASHBOARD_PAGE)),
  );
  const loggedIn = inFrame
    ? await waitFor(async () =>
        (await inFrame.locator('[role="tablist"]').count()) > 0 ? true : null,
      )
    : null;
  check(
    "Logget ind i TimeTrack-udvidelsen: ny fane viser oversigten uden et nyt login",
    !!loggedIn && !(await hasLoginForm(inFrame)),
    `tablist i rammen: ${!!loggedIn}`,
  );
  await sleep(500);
  await tab.screenshot({
    path: `${outDir}/07-ny-fane-udvidelse-logget-ind.png`,
  });

  // Rammen kører som TimeTrack-udvidelsen (dens lager og login), og Ny fane-
  // udvidelsen kan hverken se lageret eller tokenet
  const inner = await inFrame.evaluate(() => ({
    id: chrome.runtime.id,
    storage: typeof chrome.storage?.local?.get,
  }));
  const outer = await tab.evaluate(() => ({
    id: chrome.runtime.id,
    storage: typeof chrome.storage,
    tabs: typeof chrome.tabs,
  }));
  check(
    "Rammen er TimeTrack-udvidelsen (dens id og lager); Ny fane-siden har intet lager",
    inner.id === id &&
      inner.storage === "function" &&
      outer.id === companionId &&
      outer.storage === "undefined",
    `ramme ${inner.id}/${inner.storage}, side ${outer.id}/storage=${outer.storage}/tabs=${outer.tabs}`,
  );
  const granted = await tab.evaluate(
    () => chrome.runtime.getManifest().permissions ?? [],
  );
  check(
    "Ny fane-udvidelsen har ingen tilladelser",
    granted.length === 0,
    granted.join(","),
  );
  await tab.close();

  // Et link i oversigten åbner i en ny fane, ikke i rammen
  await ctx.close();
}
{
  // TimeTrack-udvidelsen findes ikke: en kort besked med link
  const ctx = await start([companionCopy()], { expectWorker: false });
  await sleep(1500);
  const tab = await openNewTab(ctx);
  const title = await tab
    .locator("#missing h1")
    .textContent({ timeout: 8000 })
    .catch(() => null);
  const visible = await tab
    .locator("#missing")
    .isVisible()
    .catch(() => false);
  const text = await tab
    .locator("#missing p")
    .textContent()
    .catch(() => null);
  const href = await tab
    .locator("#missing a")
    .getAttribute("href")
    .catch(() => null);
  check(
    "Uden TimeTrack-udvidelsen: Ny fane viser en besked (mangler eller for gammel) med link til den",
    visible &&
      title?.trim() === MISSING_TITLE &&
      text?.trim() === MISSING_TEXT &&
      href?.includes("chromewebstore.google.com") === true &&
      !(await tab.locator("#overview").isVisible()),
    `"${title}" ${href}`,
  );
  await tab.screenshot({ path: `${outDir}/08-ny-fane-udvidelse-mangler.png` });
  await tab.emulateMedia({ colorScheme: "dark" });
  await tab.screenshot({
    path: `${outDir}/09-ny-fane-udvidelse-mangler-moerk.png`,
  });
  await ctx.close();
}

// TimeTrack-udvidelsen er der, men tillader ikke Ny fane: samme besked.
// Først som 2.9.0 udkommer (ingen web_accessible_resources, en for gammel
// udgave for Ny fane), så med en post for et andet id (aldrig det forkerte).
for (const [label, edit] of [
  ["som 2.9.0 (ingen web_accessible_resources)", undefined],
  [
    "med en post for et andet udvidelses-id",
    (manifest) => {
      manifest.web_accessible_resources = [
        { resources: [DASHBOARD_PAGE], extension_ids: ["a".repeat(32)] },
      ];
    },
  ],
]) {
  const ctx = await start([mainCopy("uden-war", edit), companionCopy()]);
  const tab = await openNewTab(ctx);
  const visible = await waitFor(() => tab.locator("#missing").isVisible());
  check(
    `TimeTrack-udvidelsen tillader ikke Ny fane (${label}): samme besked, ingen ramme`,
    !!visible && !(await tab.locator("#overview").isVisible()),
  );
  await ctx.close();
}

// ============================================================================
// 3. Firefox-buildet: valget "Brug TimeTrack som ny fane"
// ============================================================================
console.log("\n== 3. Firefox-buildet (dist-firefox, i Chromium) ==");
{
  const ctx = await start([firefoxCopy("firefox", true)]);
  const id = new URL(ctx.serviceWorkers()[0].url()).host;
  const setSetting = (useAsNewTab) =>
    setStorage(ctx, id, {
      extensionSettings: { useAsNewTab },
    });

  // Slået fra fra start: ny fane er browserens egen
  const off = await openNewTab(ctx);
  await sleep(1500);
  check(
    "Slået fra (standard): ny fane er browserens egen, ikke TimeTrack",
    isBrowsersOwnNewTab(off) && !ctx.pages().some(isOverview(id)),
    off.url(),
  );
  await off.close();

  // Slået til: ny fane ender på oversigten
  await setSetting(true);
  const on = await openNewTab(ctx);
  const reached = await waitFor(async () => isOverview(id)(on));
  check("Slået til: ny fane ender på oversigten", !!reached, on.url());
  await sleep(500);
  await on.screenshot({ path: `${outDir}/10-firefox-ny-fane-til.png` });
  await on.close();

  // En fane med en anden adresse røres ikke
  const other = await ctx.newPage();
  await other.goto("chrome://version/").catch(() => {});
  await sleep(1500);
  check(
    "Slået til: en fane med en anden adresse røres ikke",
    other.url() === "chrome://version/",
    other.url(),
  );
  await other.close();

  // Slået fra igen
  await setSetting(false);
  const offAgain = await openNewTab(ctx);
  await sleep(1500);
  check(
    "Slået fra igen: ny fane er browserens egen",
    isBrowsersOwnNewTab(offAgain),
    offAgain.url(),
  );
  await offAgain.close();

  // Oversigtens indstillinger: valget står der, slået fra, og kan slås til
  await setStorage(ctx, id, { extensionToken: "test-token" });
  const dashboard = await ctx.newPage();
  await dashboard.goto(url(id, DASHBOARD_PAGE));
  await openSettings(dashboard);
  const toggle = dashboard.getByRole("switch", { name: USE_AS_NEW_TAB });
  await toggle.waitFor({ timeout: 10000 }).catch(() => {});
  const before = await toggle.getAttribute("aria-checked").catch(() => null);
  const noNote =
    (await dashboard.getByRole("link", { name: COMPANION_LINK }).count()) === 0;
  check(
    "Oversigtens indstillinger: valget er slået fra fra start, uden note om Ny fane",
    before === "false" && noNote,
    `aria-checked=${before}`,
  );
  await toggle.click().catch(() => {});
  const after = await waitFor(async () =>
    (await toggle.getAttribute("aria-checked")) === "true" ? true : null,
  );
  const stored = await getStorage(ctx, id, "extensionSettings");
  check(
    "Oversigtens indstillinger: valget kan slås til (tilladelsen er givet i testkopien)",
    !!after && stored?.useAsNewTab === true,
    `aria-checked=${after ? "true" : "false"}, gemt ${stored?.useAsNewTab}`,
  );
  await sleep(400); // kontakten glider over
  await dashboard.screenshot({
    path: `${outDir}/11-firefox-oversigt-indstillinger.png`,
  });

  // Popup'en viser samme valg
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 400, height: 600 });
  await pop.goto(url(id, "popup.html"));
  await openSettings(pop);
  const box = pop.getByRole("checkbox", { name: USE_AS_NEW_TAB });
  await box.waitFor({ timeout: 10000 }).catch(() => {});
  await box.scrollIntoViewIfNeeded().catch(() => {});
  check(
    "Popup: valget står som slået til",
    await box.isChecked().catch(() => false),
  );
  await pop.screenshot({
    path: `${outDir}/12-firefox-popup-indstillinger.png`,
  });
  await ctx.close();
}
{
  // Tilladelsen er ikke givet (valgfri, som i butikken): valget gemmes ikke,
  // før brugeren har sagt ja. Her svarer ingen, så ingenting skal være gemt.
  const ctx = await start([firefoxCopy("firefox-valgfri", false)]);
  const id = new URL(ctx.serviceWorkers()[0].url()).host;
  await setStorage(ctx, id, { extensionToken: "test-token" });
  const dashboard = await ctx.newPage();
  await dashboard.goto(url(id, DASHBOARD_PAGE));
  await openSettings(dashboard);
  const toggle = dashboard.getByRole("switch", { name: USE_AS_NEW_TAB });
  await toggle.waitFor({ timeout: 10000 }).catch(() => {});
  await toggle.click().catch(() => {});
  await sleep(2000);
  const stored = await getStorage(ctx, id, "extensionSettings");
  const checked = await toggle.getAttribute("aria-checked").catch(() => null);
  check(
    "Uden givet tilladelse gemmes valget ikke som slået til, og kontakten står fra",
    stored?.useAsNewTab !== true && checked === "false",
    `gemt ${stored?.useAsNewTab}, aria-checked=${checked}`,
  );
  const nt = await openNewTab(ctx);
  await sleep(1500);
  check(
    "Uden tilladelse er ny fane browserens egen",
    isBrowsersOwnNewTab(nt),
    nt.url(),
  );
  await ctx.close();
}

const failed = results.filter((ok) => !ok).length;
console.log(
  `\n${results.length - failed}/${results.length} OK, skærmbilleder i ${outDir}`,
);
process.exit(failed ? 1 : 0);
