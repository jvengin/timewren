/**
 * Fejler, hvis TimeTrack-udvidelsens manifest peger på udviklings-id'et til
 * "TimeTrack Ny fane" (scripts/dev-ids.mjs). Det id findes ikke i butikken, så
 * en udgivelse med det ville give en `web_accessible_resources`-post, som ingen
 * udvidelse kan bruge.
 *
 * Kør: `npm run check:release-ids` (extension-publish.yml gør det, før noget
 * bygges eller uploades). Uden `web_accessible_resources` er alt i orden: 2.9.0
 * udkommer uden koblingen, og butiksid'et kommer med en senere version
 * (RELEASE.md).
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEV_COMPANION_ID } from "./dev-ids.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * @param {{ web_accessible_resources?: { extension_ids?: string[] }[] }} manifest
 * @returns {string[]} Fejltekster; tom liste, når manifestet kan udgives.
 */
export function devIdProblems(manifest) {
  const problems = [];
  for (const entry of manifest.web_accessible_resources ?? []) {
    if ((entry.extension_ids ?? []).includes(DEV_COMPANION_ID)) {
      problems.push(
        `manifest.json har udviklings-id'et til TimeTrack Ny fane (${DEV_COMPANION_ID}) i web_accessible_resources. Brug butikkens id, eller fjern posten. Se RELEASE.md.`,
      );
    }
  }
  return problems;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const manifest = JSON.parse(
    readFileSync(join(root, "manifest.json"), "utf8"),
  );
  const problems = devIdProblems(manifest);
  for (const problem of problems) {
    console.error(
      `${process.env.GITHUB_ACTIONS ? "::error::" : "FEJL: "}${problem}`,
    );
  }
  if (problems.length > 0) process.exit(1);
  console.log("manifest.json har ikke udviklings-id'et til TimeTrack Ny fane.");
}
