import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backupStatus,
  compareRelease,
  createReleaseLookup,
  updateCheckApplies,
  updateCheckEnabled,
} from "./instance-operations";

afterEach(() => vi.unstubAllEnvs());

describe("update checking", () => {
  it("is enabled by default and either setting can turn it off", () => {
    vi.stubEnv("UPDATE_CHECK", undefined);
    expect(updateCheckEnabled(null)).toBe(true);
    expect(updateCheckEnabled("off")).toBe(false);
    vi.stubEnv("UPDATE_CHECK", "off");
    expect(updateCheckEnabled("on")).toBe(false);
  });

  it("compares release image versions numerically and leaves SHA builds undetermined", () => {
    expect(compareRelease("0.9.0-a12bc34", "0.10.0")).toBe("available");
    expect(compareRelease("0.10.0-a12bc34", "0.10.0")).toBe("current");
    expect(compareRelease("v0.11.0", "0.10.0")).toBe("ahead");
    expect(compareRelease("a12bc34", "0.10.0")).toBe("unknown");
    expect(compareRelease("1.2.3-rc.1-a12bc34", "1.2.3")).toBe("available");
    expect(compareRelease("1.2.4-rc.1-a12bc34", "1.2.3")).toBe("ahead");
    // Main-branch images carry the full 40-character SHA.
    expect(
      compareRelease("0123456789abcdef0123456789abcdef01234567", "1.2.3"),
    ).toBe("unknown");
    expect(compareRelease(null, "1.2.3")).toBe("unknown");
  });

  it("makes only a fixed anonymous GET, deduplicated and cached for 24 hours", async () => {
    let now = 0;
    const fetcher = vi.fn(async () => Response.json({ tag_name: "v0.10.0" }));
    const lookup = createReleaseLookup(fetcher, () => now);
    expect(await Promise.all([lookup(), lookup()])).toEqual([
      "0.10.0",
      "0.10.0",
    ]);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      "https://api.github.com/repos/timewren/timewren/releases/latest",
      {
        method: "GET",
        headers: { Accept: "application/vnd.github+json" },
        credentials: "omit",
        redirect: "error",
        signal: expect.any(AbortSignal),
      },
    );
    now = 86_399_999;
    await lookup();
    expect(fetcher).toHaveBeenCalledTimes(1);
    now += 1;
    await lookup();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("returns unavailable for invalid release data and retries after an hour", async () => {
    let now = 0;
    const fetcher = vi.fn(async () => Response.json({ tag_name: "nightly" }));
    const lookup = createReleaseLookup(fetcher, () => now);
    expect(await lookup()).toBeNull();
    expect(await lookup()).toBeNull();
    expect(fetcher).toHaveBeenCalledOnce();
    now = 3_599_999;
    await lookup();
    expect(fetcher).toHaveBeenCalledOnce();
    now += 1;
    await lookup();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("retries a network failure after an hour, not a day", async () => {
    let now = 0;
    const fetcher = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const lookup = createReleaseLookup(fetcher, () => now);
    expect(await lookup()).toBeNull();
    now = 60 * 60 * 1000;
    await lookup();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("only applies to the selfhost build", () => {
    vi.stubEnv("BUILD_PROFILE", "full");
    expect(updateCheckApplies()).toBe(false);
    vi.stubEnv("BUILD_PROFILE", "selfhost");
    expect(updateCheckApplies()).toBe(true);
  });
});

describe("backup status", () => {
  it("reads only the timestamp of a configured marker file", async () => {
    vi.stubEnv("BACKUP_STATUS_FILE", undefined);
    await expect(backupStatus()).resolves.toEqual({
      configured: false,
      lastBackupAt: null,
    });

    const directory = await mkdtemp(join(tmpdir(), "timewren-backup-test-"));
    try {
      const marker = join(directory, "last-success");
      vi.stubEnv("BACKUP_STATUS_FILE", marker);
      await expect(backupStatus()).resolves.toEqual({
        configured: true,
        lastBackupAt: null,
      });
      await writeFile(marker, "");
      const timestamp = new Date("2025-10-01T00:00:00Z");
      await utimes(marker, timestamp, timestamp);
      await expect(backupStatus()).resolves.toEqual({
        configured: true,
        lastBackupAt: timestamp,
      });
    } finally {
      await rm(directory, { recursive: true });
    }
  });
});
