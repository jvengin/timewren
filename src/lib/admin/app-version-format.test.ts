import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareRelease } from "./instance-operations";

/**
 * Settings compares APP_VERSION with the latest release (#1386). The value is
 * produced by shell lines in two release workflows, so this test runs those
 * exact lines and checks that compareRelease understands the result.
 */
const ROOT = process.cwd();
const SHA = "0123456789abcdef0123456789abcdef01234567";

function workflowLine(path: string, pattern: RegExp): string {
  const line = readFileSync(join(ROOT, path), "utf8")
    .split("\n")
    .find((text) => pattern.test(text));
  if (!line) throw new Error(`${path}: no line matches ${pattern}`);
  return line.replace(/^\s*(?:run:\s*)?/, "");
}

/** Runs one workflow shell line and returns what it wrote to the output file. */
function runLine(
  command: string,
  outputVar: "GITHUB_ENV" | "GITHUB_OUTPUT",
  env: Record<string, string>,
): string {
  const dir = mkdtempSync(join(tmpdir(), "app-version-"));
  const file = join(dir, "out");
  try {
    execFileSync("bash", ["-c", command], {
      env: {
        ...process.env,
        ...env,
        GITHUB_SHA: SHA,
        [outputVar]: file,
      },
    });
    return readFileSync(file, "utf8").trim();
  } finally {
    rmSync(dir, { recursive: true });
  }
}

// In the TimeWren export the overlay is the repository's own workflow
// directory, and TimeTrack's Docker workflow is not there.
const OVERLAY_IMAGE = "scripts/oss/overlay/.github/workflows/image.yml";
const IMAGE_WORKFLOW = existsSync(join(ROOT, OVERLAY_IMAGE))
  ? OVERLAY_IMAGE
  : ".github/workflows/image.yml";
const TIMETRACK_DOCKER = ".github/workflows/docker-build.yml";

describe("APP_VERSION of release images", () => {
  it.skipIf(!existsSync(join(ROOT, TIMETRACK_DOCKER)))(
    "TimeTrack's tag build writes a version compareRelease reads",
    () => {
      const line = workflowLine(TIMETRACK_DOCKER, /APP_VERSION=\$\{PKG\}/);
      const output = runLine(line, "GITHUB_ENV", { PKG: "1.2.3" });
      expect(output).toBe("APP_VERSION=1.2.3-0123456");
      expect(compareRelease(output.slice("APP_VERSION=".length), "1.2.3")).toBe(
        "current",
      );
    },
  );

  it("the TimeWren image build passes the computed version to the image", () => {
    const workflow = readFileSync(join(ROOT, IMAGE_WORKFLOW), "utf8");
    expect(workflow).toMatch(
      /^\s*APP_VERSION=\$\{\{ steps\.app-version\.outputs\.value \}\}$/m,
    );
    expect(workflow).not.toMatch(/APP_VERSION=\$\{\{ github\.sha \}\}/);
  });

  it.each([
    ["v1.2.3", "1.2.3-0123456", "current"],
    ["v1.2.2", "1.2.2-0123456", "available"],
    ["v1.2.3-rc.1", "1.2.3-rc.1-0123456", "available"],
  ])("the TimeWren image build turns %s into %s", (tag, version, status) => {
    const line = workflowLine(IMAGE_WORKFLOW, /value=\$\{VERSION#v\}/);
    expect(runLine(line, "GITHUB_OUTPUT", { VERSION: tag })).toBe(
      `value=${version}`,
    );
    expect(compareRelease(version, "1.2.3")).toBe(status);
  });
});
