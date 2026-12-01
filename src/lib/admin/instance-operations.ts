import { stat } from "node:fs/promises";

const RELEASE_URL =
  "https://api.github.com/repos/timewren/timewren/releases/latest";
const RELEASE_CACHE_MS = 24 * 60 * 60 * 1000;
// A failed lookup (network blip, GitHub's anonymous rate limit) is retried
// sooner than a successful one.
const RELEASE_FAILURE_CACHE_MS = 60 * 60 * 1000;
const RELEASE_VERSION = /^v?(\d+)\.(\d+)\.(\d+)$/;
/**
 * Release images carry `X.Y.Z-<sha7>` or `X.Y.Z-<pre>-<sha7>` in APP_VERSION
 * (TimeTrack's docker-build.yml and the TimeWren image.yml overlay; the
 * format is pinned by app-version-format.test.ts). Main-branch builds carry a
 * full SHA and stay undetermined.
 */
const DEPLOYED_RELEASE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const BUILD_SHA_SUFFIX = /-[a-f0-9]{7}$/i;

/** The update check targets TimeWren releases, so it only runs there. */
export function updateCheckApplies() {
  return process.env.BUILD_PROFILE === "selfhost";
}

export const UPDATE_CHECK_SETTING = "update_check";

export function updateCheckLocked() {
  return process.env.UPDATE_CHECK?.trim().toLowerCase() === "off";
}

export function updateCheckEnabled(setting: string | null) {
  return !updateCheckLocked() && setting !== "off";
}

export function compareRelease(deployed: string | null, latest: string) {
  const current = deployed
    ?.trim()
    .replace(BUILD_SHA_SUFFIX, "")
    .match(DEPLOYED_RELEASE);
  const release = latest.match(RELEASE_VERSION);
  if (!current || !release) return "unknown";
  for (const part of [1, 2, 3]) {
    const difference = Number(current[part]) - Number(release[part]);
    if (difference < 0) return "available";
    if (difference > 0) return "ahead";
  }
  // 1.2.3-rc.1 comes before the 1.2.3 release.
  return current[4] ? "available" : "current";
}

export function createReleaseLookup(
  fetchRelease: typeof fetch,
  now: () => number = Date.now,
) {
  let cached: { expiresAt: number; result: Promise<string | null> } | undefined;

  async function requestLatest() {
    try {
      const response = await fetchRelease(RELEASE_URL, {
        method: "GET",
        headers: { Accept: "application/vnd.github+json" },
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      const { tag_name } = (await response.json()) as { tag_name?: unknown };
      return typeof tag_name === "string" && RELEASE_VERSION.test(tag_name)
        ? tag_name.replace(/^v/, "")
        : null;
    } catch {
      return null;
    }
  }

  return function latestRelease() {
    const time = now();
    if (!cached || cached.expiresAt <= time) {
      const entry = {
        expiresAt: time + RELEASE_CACHE_MS,
        result: requestLatest(),
      };
      cached = entry;
      void entry.result.then((latest) => {
        if (latest === null) entry.expiresAt = time + RELEASE_FAILURE_CACHE_MS;
      });
    }
    return cached.result;
  };
}

export const latestRelease = createReleaseLookup((url, options) =>
  fetch(url, options),
);

export async function backupStatus() {
  const marker = process.env.BACKUP_STATUS_FILE?.trim();
  if (!marker) return { configured: false, lastBackupAt: null };
  try {
    const file = await stat(marker);
    return {
      configured: true,
      lastBackupAt: file.isFile() ? file.mtime : null,
    };
  } catch {
    return { configured: true, lastBackupAt: null };
  }
}
