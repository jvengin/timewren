#!/usr/bin/env node
/**
 * Bygger og pakker TimeTrack Ny fane (companion-newtab/), den lille Chrome-
 * udvidelse, der viser oversigten fra TimeTrack-udvidelsen på Chromes nye fane.
 *
 *   node scripts/companion.mjs build      dist-companion/
 *   node scripts/companion.mjs package    build, og så
 *                                         release/timetrack-newtab-v<version>.zip
 *
 * Udvidelsen har ingen afhængigheder og ingen byggetrin: build kopierer
 * kildefilerne, og ikonerne er TimeTrack-udvidelsens egne (public/icons).
 *
 * Zippen skrives her i Node, så den bliver ens på alle styresystemer (ingen
 * `zip` på runneren, ingen backslash i stierne på Windows) og kan testes af
 * npm run test:build. `key` i manifestet står kun i dist-companion/, så
 * udvidelsen får samme id uden for butikken (se scripts/extension-id.mjs);
 * den kommer ikke med i zippen til Chrome Web Store, som giver udvidelsen sit
 * eget id.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "companion-newtab");
const SOURCE_FILES = [
  "manifest.json",
  "newtab.html",
  "newtab.css",
  "newtab.js",
];
const ICONS = ["icon-16.png", "icon-32.png", "icon-48.png", "icon-128.png"];
/**
 * Sprogene i `_locales`. `en` er standardsproget (`default_locale` i
 * manifestet), så intet sprog falder tilbage til dansk; `da` er med.
 */
export const COMPANION_LOCALES = ["da", "en"];

export const companionPaths = {
  source,
  dist: join(root, "dist-companion"),
  release: join(root, "release"),
};

export function companionVersion() {
  return JSON.parse(readFileSync(join(source, "manifest.json"), "utf8"))
    .version;
}

/** Kopierer kildefilerne og ikonerne til dist-companion/. */
export function buildCompanion(outDir = companionPaths.dist) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, "icons"), { recursive: true });
  for (const file of SOURCE_FILES)
    cpSync(join(source, file), join(outDir, file));
  cpSync(join(source, "_locales"), join(outDir, "_locales"), {
    recursive: true,
  });
  for (const icon of ICONS) {
    cpSync(join(root, "public", "icons", icon), join(outDir, "icons", icon));
  }
  return outDir;
}

// --- ZIP (kun det, butikkerne kræver: deflate, UTF-8-navne, forward slash) ---

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Tid og dato er fast (1. jan. 1980), så to pakninger giver samme zip. */
const DOS_TIME = 0;
const DOS_DATE = 0x21;

/** entries: [{ name: "sti/med/forward/slash", data: Buffer }] */
export function createZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 navne
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // lavet på Unix
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38); // -rw-r--r--
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);

    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** Filnavnene i en zip, læst fra slutningen (end of central directory). */
export function zipEntryNames(zip) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("ikke en zip: end of central directory mangler");
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) {
      throw new Error("ødelagt zip: central directory");
    }
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    names.push(zip.toString("utf8", at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

/**
 * Pakker dist-companion/ til en zip, uden `key`. Fejler højt, hvis pakken ikke
 * er klar til butikken. Giver stien til zippen.
 */
export function packageCompanion({
  dist = companionPaths.dist,
  outDir = companionPaths.release,
} = {}) {
  if (!existsSync(dist)) {
    throw new Error(`Mangler "${dist}": kør "npm run build:companion" først`);
  }
  const manifest = JSON.parse(
    readFileSync(join(dist, "manifest.json"), "utf8"),
  );
  const { key: _key, ...storeManifest } = manifest;
  const entries = [...walk(dist)]
    .map((path) => relative(dist, path).split("\\").join("/"))
    .sort()
    .map((name) => ({
      name,
      data:
        name === "manifest.json"
          ? Buffer.from(`${JSON.stringify(storeManifest, null, 2)}\n`)
          : readFileSync(join(dist, name)),
    }));

  mkdirSync(outDir, { recursive: true });
  const zipPath = join(outDir, `timetrack-newtab-v${manifest.version}.zip`);
  const zip = createZip(entries);
  writeFileSync(zipPath, zip);
  verifyCompanionZip(zip, manifest.version);
  return zipPath;
}

/** Fejler højt, hvis zippen ikke kan uploades til Chrome Web Store. */
export function verifyCompanionZip(zip, expectedVersion) {
  const names = zipEntryNames(zip);
  const backslashed = names.filter((name) => name.includes("\\"));
  if (backslashed.length > 0) {
    throw new Error(`stier med backslash i zippen, fx "${backslashed[0]}"`);
  }
  const required = [
    "manifest.json",
    "newtab.html",
    "newtab.css",
    "newtab.js",
    ...ICONS.map((icon) => `icons/${icon}`),
    ...COMPANION_LOCALES.map((l) => `_locales/${l}/messages.json`),
  ];
  for (const name of required) {
    if (!names.includes(name)) throw new Error(`${name} mangler i zippen`);
  }
  const unexpected = names.filter((name) => !required.includes(name));
  if (unexpected.length > 0) {
    throw new Error(`uventede filer i zippen: ${unexpected.join(", ")}`);
  }
  const manifestEntry = readZipEntry(zip, "manifest.json");
  const manifest = JSON.parse(manifestEntry.toString("utf8"));
  if ("key" in manifest) {
    throw new Error("manifestet i zippen har en `key` (kun til udvikling)");
  }
  if (manifest.version !== expectedVersion) {
    throw new Error(
      `manifestet siger version ${manifest.version}, ikke ${expectedVersion}`,
    );
  }
  return names.length;
}

/** Indholdet af én fil i zippen (kun deflate og stored, som createZip bruger). */
export function readZipEntry(zip, wanted) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(at + 10);
    const compressedSize = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const localAt = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    if (name === wanted) {
      const dataAt =
        localAt +
        30 +
        zip.readUInt16LE(localAt + 26) +
        zip.readUInt16LE(localAt + 28);
      const data = zip.subarray(dataAt, dataAt + compressedSize);
      return method === 8 ? inflateRawSync(data) : data;
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`${wanted} findes ikke i zippen`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const command = process.argv[2];
  if (command === "build") {
    console.log(`Built ${relative(process.cwd(), buildCompanion())}`);
  } else if (command === "package") {
    buildCompanion();
    const zipPath = packageCompanion();
    const names = zipEntryNames(readFileSync(zipPath));
    console.log(
      `Packaged ${relative(process.cwd(), zipPath)} (${names.length} filer, verificeret)`,
    );
  } else {
    console.error("Brug: node scripts/companion.mjs build|package");
    process.exit(2);
  }
}
