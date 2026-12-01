import { describe, expect, it } from "vitest";
import {
  bestEffort,
  cacheKey,
  currentKey,
  entriesToPrune,
  KEY_FILES,
  profileOf,
  routeSummary,
} from "./next-build-cache.mjs";

const base = {
  platform: "linux",
  arch: "x64",
  nodeVersion: "v22.20.1",
  nextVersion: "16.4.6",
  profile: "full",
  env: { NEXT_PUBLIC_BRAND: "timetrack", HOME: "/home/runner" },
  files: { "package-lock.json": "lock v1", "next.config.ts": "config v1" },
};

describe("next-build-cache key", () => {
  it("names profile, platform, Node major and Next version", () => {
    expect(cacheKey(base)).toMatch(
      /^next-full-linux-x64-node22-next16\.4\.6-[0-9a-f]{16}$/,
    );
  });

  it("is stable for the same inputs, in any order", () => {
    const reordered = {
      ...base,
      env: { HOME: "/home/runner", NEXT_PUBLIC_BRAND: "timetrack" },
      files: { "next.config.ts": "config v1", "package-lock.json": "lock v1" },
    };
    expect(cacheKey(reordered)).toBe(cacheKey(base));
  });

  it("changes with every input that should force a cold build", () => {
    const changes = [
      { platform: "darwin" },
      { arch: "arm64" },
      { nodeVersion: "v24.1.0" },
      { nextVersion: "16.5.0" },
      { profile: "selfhost" },
      { env: { ...base.env, NEXT_PUBLIC_BRAND: "timewren" } },
      { env: { ...base.env, NEXT_PUBLIC_SENTRY_DSN: "https://x" } },
      { files: { ...base.files, "package-lock.json": "lock v2" } },
      { files: { ...base.files, "next.config.ts": "config v2" } },
      { files: { ...base.files, "tsconfig.json": null } },
    ];
    const keys = new Set([
      cacheKey(base),
      ...changes.map((c) => cacheKey({ ...base, ...c })),
    ]);
    expect(keys.size).toBe(changes.length + 1);
  });

  it("ignores other env vars and Node minor versions", () => {
    expect(
      cacheKey({
        ...base,
        nodeVersion: "v22.21.0",
        env: { ...base.env, HOME: "/root", GITHUB_SHA: "abc" },
      }),
    ).toBe(cacheKey(base));
  });

  it("builds a key for this checkout from the key files", () => {
    expect(KEY_FILES).toContain("package-lock.json");
    expect(currentKey({ BUILD_PROFILE: "selfhost" })).toMatch(
      /^next-selfhost-/,
    );
    expect(currentKey({})).toMatch(/^next-full-/);
  });
});

describe("next-build-cache pruning", () => {
  const key = (profile: string, hash: string) =>
    `next-${profile}-linux-x64-node22-next16.4.6-${hash}`;

  it("keeps the saved entry and the newest other one per profile", () => {
    const entries = [
      { name: key("full", "a"), mtimeMs: 1 },
      { name: key("full", "b"), mtimeMs: 3 },
      { name: key("full", "c"), mtimeMs: 2 },
      { name: key("full", "d"), mtimeMs: 4 },
      { name: key("selfhost", "e"), mtimeMs: 0 },
      { name: `${key("full", "f")}.tmp-123`, mtimeMs: 0 },
    ];
    expect(entriesToPrune(entries, key("full", "d")).sort()).toEqual([
      key("full", "a"),
      key("full", "c"),
    ]);
    expect(profileOf(key("selfhost", "e"))).toBe("selfhost");
  });
});

describe("route manifest summary", () => {
  const manifests = (buildId: string) => ({
    routes: {
      staticRoutes: [{ page: "/b" }, { page: "/a" }],
      dynamicRoutes: [{ page: "/blog/[slug]" }],
      redirects: [{ source: "/old", destination: "/new" }],
      rewrites: { beforeFiles: [], afterFiles: [], fallback: [] },
      buildId,
    },
    prerender: {
      routes: {
        "/a": { srcRoute: null, initialRevalidateSeconds: false },
        "/blog/x": { srcRoute: "/blog/[slug]", initialRevalidateSeconds: 60 },
      },
      dynamicRoutes: { "/blog/[slug]": {} },
      preview: { previewModeId: buildId },
    },
    appPathRoutes: { "/(marketing)/a/page": "/a" },
    appPaths: { "/(marketing)/a/page": `app/a/page-${buildId}.js` },
    pages: { "/_app": "pages/_app.js" },
  });

  it("ignores build ids, preview keys and chunk names", () => {
    expect(routeSummary(manifests("one"))).toEqual(
      routeSummary(manifests("two")),
    );
  });

  it("changes when a route or its revalidation changes", () => {
    const before = routeSummary(manifests("one"));
    const added = manifests("one");
    added.routes.staticRoutes.push({ page: "/c" });
    expect(routeSummary(added)).not.toEqual(before);

    const revalidated = manifests("one");
    revalidated.prerender.routes["/blog/x"].initialRevalidateSeconds = 300;
    expect(routeSummary(revalidated)).not.toEqual(before);
  });
});

describe("next-build-cache bestEffort", () => {
  const quiet = () => {
    const warnings: string[] = [];
    return { warnings, log: { warn: (m: string) => warnings.push(m) } };
  };

  it("returns true and skips cleanup when the action works", () => {
    const { warnings, log } = quiet();
    let cleaned = false;
    const ok = bestEffort(
      "save",
      () => {},
      () => {
        cleaned = true;
      },
      log,
    );
    expect(ok).toBe(true);
    expect(cleaned).toBe(false);
    expect(warnings).toEqual([]);
  });

  it("turns a copy failure into a warning and cleans up instead of failing the job", () => {
    const { warnings, log } = quiet();
    let cleaned = false;
    const enospc = () => {
      throw new Error("ENOSPC: no space left on device, copyfile");
    };
    const ok = bestEffort(
      "save",
      enospc,
      () => {
        cleaned = true;
      },
      log,
    );
    expect(ok).toBe(false);
    expect(cleaned).toBe(true);
    expect(warnings[0]).toMatch(
      /^::warning title=next-build-cache::save failed.*ENOSPC/,
    );
  });

  it("survives a failing cleanup too", () => {
    const { warnings, log } = quiet();
    const boom = () => {
      throw new Error("boom");
    };
    expect(bestEffort("restore", boom, boom, log)).toBe(false);
    expect(warnings).toHaveLength(2);
  });
});
