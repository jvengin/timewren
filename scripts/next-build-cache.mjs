#!/usr/bin/env node
// Turbopack's persistent build cache (.next/cache) for `npm run build` on the
// warm CI runners (#1361). Next.js 16.4 turns on
// experimental.turbopackFileSystemCacheForBuild by default; a build is only
// fast when .next/cache from an earlier build is back in place, and
// actions/checkout removes it with the rest of the untracked files.
//
//   node scripts/next-build-cache.mjs key        print the cache key
//   node scripts/next-build-cache.mjs restore    copy the entry into .next/cache
//   node scripts/next-build-cache.mjs save       copy .next/cache into the entry
//   node scripts/next-build-cache.mjs manifest   print a digest of the route manifests
//
// The entries live on the runner host, in NEXT_BUILD_CACHE_DIR (default
// ~/.cache/timetrack/next-build), not in the GitHub cache service: one entry
// is about 2 GB per build profile. The key holds everything that should start
// a cold build even though Turbopack would invalidate on it by itself, as a
// guard against stale output: OS, CPU architecture, Node major, Next version,
// the lockfile, the build config files, BUILD_PROFILE and the NEXT_PUBLIC_*
// values. Source files are not in the key; Turbopack tracks those itself, and
// the manifest digest shows whether a cached build produced the same routes as
// a cold one (docs/ci.md, "Next.js build cache").
// NEXT_BUILD_CACHE=off skips restore and save.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

/** Raise to throw every cached entry away (a bad cache, a Turbopack bug). */
export const CACHE_GENERATION = 1;

/** Files whose content changes what the build produces, besides the sources. */
export const KEY_FILES = [
  "package-lock.json",
  "next.config.ts",
  "tsconfig.json",
  "tsconfig.selfhost.json",
  "postcss.config.mjs",
  "scripts/build.mjs",
];

/** Entries kept per build profile; older ones are removed on save. */
export const KEEP_PER_PROFILE = 2;

/**
 * The cache key. Pure: everything comes in through `input`.
 * @param {{ platform: string, arch: string, nodeVersion: string,
 *   nextVersion: string, profile: string, env: Record<string, string | undefined>,
 *   files: Record<string, string | null> }} input
 */
export function cacheKey(input) {
  const hash = createHash("sha256");
  hash.update(`generation=${CACHE_GENERATION}\n`);
  for (const name of Object.keys(input.files).sort()) {
    const content = input.files[name];
    hash.update(`file ${name} ${content === null ? "-" : sha256(content)}\n`);
  }
  for (const name of Object.keys(input.env).sort()) {
    if (!name.startsWith("NEXT_PUBLIC_")) continue;
    hash.update(`env ${name}=${input.env[name] ?? ""}\n`);
  }
  const nodeMajor = input.nodeVersion.replace(/^v/, "").split(".")[0];
  const profile = input.profile || "full";
  return [
    "next",
    profile,
    `${input.platform}-${input.arch}`,
    `node${nodeMajor}`,
    `next${input.nextVersion}`,
    hash.digest("hex").slice(0, 16),
  ].join("-");
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function readOrNull(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** @param {Record<string, string | undefined>} [env] */
export function currentKey(env = process.env) {
  const next = JSON.parse(
    readFileSync(join(root, "node_modules/next/package.json"), "utf8"),
  );
  const files = {};
  for (const name of KEY_FILES) files[name] = readOrNull(join(root, name));
  return cacheKey({
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    nextVersion: next.version,
    profile: env.BUILD_PROFILE || "full",
    env,
    files,
  });
}

/** Profile part of a key: "next-full-linux-x64-…" -> "full". */
export function profileOf(key) {
  return key.split("-")[1];
}

/**
 * Entries to delete after saving `keep` for its profile: everything beyond
 * the newest KEEP_PER_PROFILE of that profile, never `keep` itself.
 * @param {{ name: string, mtimeMs: number }[]} entries
 */
export function entriesToPrune(entries, keep, limit = KEEP_PER_PROFILE) {
  const profile = profileOf(keep);
  const same = entries
    .filter(
      (e) => e.name.startsWith("next-") && !/\.(tmp|old)-\d+$/.test(e.name),
    )
    .filter((e) => profileOf(e.name) === profile)
    .filter((e) => e.name !== keep)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return same.slice(Math.max(0, limit - 1)).map((e) => e.name);
}

/**
 * The parts of the build output that say which routes exist and how they are
 * rendered, without the values that change on every build (build id, preview
 * keys, hashed chunk names). Two builds of the same commit, cold and cached,
 * must give the same digest.
 */
export function routeSummary(manifests) {
  const routes = manifests.routes ?? {};
  const prerender = manifests.prerender ?? {};
  const pick = (list = []) =>
    list.map((r) => r.page ?? r.source ?? r.regex).sort();
  return {
    appPaths: Object.keys(manifests.appPaths ?? {}).sort(),
    appPathRoutes: Object.entries(manifests.appPathRoutes ?? {})
      .map(([k, v]) => `${k} -> ${v}`)
      .sort(),
    pages: Object.keys(manifests.pages ?? {}).sort(),
    staticRoutes: pick(routes.staticRoutes),
    dynamicRoutes: pick(routes.dynamicRoutes),
    redirects: (routes.redirects ?? [])
      .map((r) => `${r.source} -> ${r.destination}`)
      .sort(),
    rewrites: JSON.stringify(routes.rewrites ?? null),
    prerendered: Object.entries(prerender.routes ?? {})
      .map(
        ([path, r]) =>
          `${path} ${r.srcRoute ?? ""} ${JSON.stringify(r.initialRevalidateSeconds ?? null)}`,
      )
      .sort(),
    prerenderDynamic: Object.keys(prerender.dynamicRoutes ?? {}).sort(),
  };
}

function readJson(path) {
  const text = readOrNull(path);
  return text === null ? undefined : JSON.parse(text);
}

function manifestDigest(dir = join(root, ".next")) {
  const summary = routeSummary({
    routes: readJson(join(dir, "routes-manifest.json")),
    prerender: readJson(join(dir, "prerender-manifest.json")),
    appPathRoutes: readJson(join(dir, "app-path-routes-manifest.json")),
    appPaths: readJson(join(dir, "server/app-paths-manifest.json")),
    pages: readJson(join(dir, "server/pages-manifest.json")),
  });
  const counts = Object.fromEntries(
    Object.entries(summary).map(([k, v]) => [
      k,
      Array.isArray(v) ? v.length : 1,
    ]),
  );
  return { digest: sha256(JSON.stringify(summary)), counts, summary };
}

function cacheDir(env = process.env) {
  return (
    env.NEXT_BUILD_CACHE_DIR ||
    join(
      env.XDG_CACHE_HOME || join(homedir(), ".cache"),
      "timetrack/next-build",
    )
  );
}

/** cp -a with reflinks where the filesystem has them; Node's cpSync otherwise. */
function copyTree(from, to) {
  if (process.platform === "linux") {
    const r = spawnSync("cp", ["-a", "--reflink=auto", from, to], {
      stdio: "inherit",
    });
    if (r.status === 0) return;
  }
  cpSync(from, to, { recursive: true, preserveTimestamps: true });
}

function duSize(path) {
  const r = spawnSync("du", ["-sh", path], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.split("\t")[0] : "?";
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  }
}

function restore() {
  const key = currentKey();
  const entry = join(cacheDir(), key);
  const target = join(root, ".next/cache");
  output("key", key);
  if (!existsSync(entry)) {
    console.log(`next-build-cache: miss ${key} (cold build)`);
    output("hit", "false");
    return;
  }
  rmSync(target, { recursive: true, force: true });
  mkdirSync(join(root, ".next"), { recursive: true });
  const started = Date.now();
  copyTree(entry, target);
  const now = new Date();
  utimesSync(entry, now, now); // newest first when pruning
  console.log(
    `next-build-cache: hit ${key}, ${duSize(target)} restored in ${((Date.now() - started) / 1000).toFixed(1)} s`,
  );
  output("hit", "true");
}

function save() {
  const key = currentKey();
  const source = join(root, ".next/cache");
  if (!existsSync(source)) {
    console.log("next-build-cache: no .next/cache to save");
    return;
  }
  const dir = cacheDir();
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, key);
  const tmp = `${entry}.tmp-${process.pid}`;
  const old = `${entry}.old-${process.pid}`;
  const started = Date.now();
  rmSync(tmp, { recursive: true, force: true });
  copyTree(source, tmp);
  if (existsSync(entry)) renameSync(entry, old);
  renameSync(tmp, entry);
  rmSync(old, { recursive: true, force: true });

  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => ({
      name: d.name,
      mtimeMs: statSync(join(dir, d.name)).mtimeMs,
    }));
  for (const name of entriesToPrune(entries, key)) {
    rmSync(join(dir, name), { recursive: true, force: true });
    console.log(`next-build-cache: pruned ${name}`);
  }
  // Leftovers from a save that was killed.
  for (const e of entries) {
    if (/\.(tmp|old)-\d+$/.test(e.name) && Date.now() - e.mtimeMs > 3600e3) {
      rmSync(join(dir, e.name), { recursive: true, force: true });
    }
  }
  console.log(
    `next-build-cache: saved ${key}, ${duSize(entry)} in ${((Date.now() - started) / 1000).toFixed(1)} s`,
  );
}

/**
 * The cache is only a speed-up, so a failed restore or save (full disk, an
 * unreadable or half-deleted entry) must not fail the build job. Runs `fn`;
 * on an error it logs a GitHub warning, runs `cleanup` and returns false.
 * @param {string} action
 * @param {() => void} fn
 * @param {() => void} [cleanup]
 * @param {{ warn: (message: string) => void }} [log]
 */
export function bestEffort(action, fn, cleanup = () => {}, log = console) {
  try {
    fn();
    return true;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    log.warn(
      `::warning title=next-build-cache::${action} failed, continuing without the cache: ${reason}`,
    );
    try {
      cleanup();
    } catch (cleanupError) {
      log.warn(
        `next-build-cache: cleanup after the failed ${action} failed too: ${cleanupError}`,
      );
    }
    return false;
  }
}

function main() {
  const command = process.argv[2];
  const off = process.env.NEXT_BUILD_CACHE === "off";
  switch (command) {
    case "key":
      console.log(currentKey());
      return;
    case "restore":
      if (off) console.log("next-build-cache: off (NEXT_BUILD_CACHE=off)");
      else
        bestEffort("restore", restore, () => {
          // A partial copy is worse than none: build cold instead.
          rmSync(join(root, ".next/cache"), { recursive: true, force: true });
          output("hit", "false");
        });
      return;
    case "save":
      if (off) console.log("next-build-cache: off (NEXT_BUILD_CACHE=off)");
      else
        bestEffort("save", save, () => {
          // Drop this run's half-written copy; an existing entry stays as is.
          const dir = cacheDir();
          if (!existsSync(dir)) return;
          for (const name of readdirSync(dir)) {
            if (name.endsWith(`.tmp-${process.pid}`)) {
              rmSync(join(dir, name), { recursive: true, force: true });
            }
            // Put back an entry that was moved aside but not replaced.
            const suffix = `.old-${process.pid}`;
            const entry = join(dir, name.slice(0, -suffix.length));
            if (name.endsWith(suffix) && !existsSync(entry)) {
              renameSync(join(dir, name), entry);
            }
          }
        });
      return;
    case "manifest": {
      const { digest, counts, summary } = manifestDigest(
        process.argv[3] ? resolve(process.argv[3]) : undefined,
      );
      if (process.argv.includes("--json")) {
        console.log(JSON.stringify(summary, null, 2));
        return;
      }
      console.log(`route-manifest ${digest} ${JSON.stringify(counts)}`);
      output("manifest", digest);
      return;
    }
    default:
      console.error(
        "usage: next-build-cache.mjs key | restore | save | manifest [dir] [--json]",
      );
      process.exit(2);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
