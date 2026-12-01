#!/usr/bin/env node
// `npm run lint:promises`: Oxlint's type-aware promise rules next to Biome
// (#1361). Biome stays the formatter and main linter; .oxlintrc.json turns on
// only typescript/no-floating-promises and typescript/no-misused-promises,
// which Biome does not have.
//
// The findings that existed when the rules came in are baselined per file and
// rule in scripts/lint-promises-baseline.json (all of them client code that
// drops a query invalidation or refetch). The check fails when a file gets a
// finding it did not have, or more of one, so new code must handle its
// promises (await, .catch, or `void` for a deliberate fire-and-forget).
// Server code (src/lib, src/app/api, scripts) has no baselined findings.
//
//   npm run lint:promises            check against the baseline
//   npm run lint:promises -- --update  rewrite the baseline (after fixes)
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const BASELINE = resolve(root, "scripts/lint-promises-baseline.json");
export const PATHS = ["src", "scripts"];

/** Short rule name: "typescript(no-floating-promises)" -> "no-floating-promises". */
export function ruleName(code) {
  const match = /\(([^)]+)\)$/.exec(code ?? "");
  return match ? match[1] : String(code);
}

/** Oxlint JSON diagnostics -> { file: { rule: count } }, keys sorted. */
export function countFindings(diagnostics, cwd = root) {
  const counts = {};
  for (const d of diagnostics) {
    const file = relative(cwd, resolve(cwd, d.filename)).split("\\").join("/");
    const rule = ruleName(d.code);
    counts[file] ??= {};
    counts[file][rule] = (counts[file][rule] ?? 0) + 1;
  }
  return sortCounts(counts);
}

export function sortCounts(counts) {
  const sorted = {};
  for (const file of Object.keys(counts).sort()) {
    sorted[file] = {};
    for (const rule of Object.keys(counts[file]).sort()) {
      sorted[file][rule] = counts[file][rule];
    }
  }
  return sorted;
}

/**
 * Regressions: file/rule pairs above the baseline (new files included).
 * Improvements: pairs below it, so the baseline can be lowered.
 */
export function compareToBaseline(current, baseline) {
  const regressions = [];
  const improvements = [];
  const keys = new Set([...Object.keys(current), ...Object.keys(baseline)]);
  for (const file of [...keys].sort()) {
    const rules = new Set([
      ...Object.keys(current[file] ?? {}),
      ...Object.keys(baseline[file] ?? {}),
    ]);
    for (const rule of [...rules].sort()) {
      const now = current[file]?.[rule] ?? 0;
      const allowed = baseline[file]?.[rule] ?? 0;
      if (now > allowed) regressions.push({ file, rule, now, allowed });
      else if (now < allowed) improvements.push({ file, rule, now, allowed });
    }
  }
  return { regressions, improvements };
}

function runOxlint() {
  const bin = resolve(root, "node_modules/.bin/oxlint");
  const result = spawnSync(bin, ["--type-aware", "-f", "json", ...PATHS], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  // Exit 1 means findings; anything else (bad config, crash) is a failure.
  if (result.status !== 0 && result.status !== 1) {
    process.stderr.write(result.stderr);
    throw new Error(`oxlint exited with ${result.status}`);
  }
  const report = JSON.parse(result.stdout);
  return report.diagnostics ?? [];
}

function main() {
  const update = process.argv.includes("--update");
  const diagnostics = runOxlint();
  const current = countFindings(diagnostics);
  const total = diagnostics.length;

  if (update) {
    writeFileSync(BASELINE, `${JSON.stringify(current, null, 2)}\n`);
    console.log(
      `lint:promises: baseline written, ${total} findings in ${Object.keys(current).length} files`,
    );
    return;
  }

  const baseline = JSON.parse(readFileSync(BASELINE, "utf8"));
  const { regressions, improvements } = compareToBaseline(current, baseline);
  if (regressions.length > 0) {
    const bad = new Set(regressions.map((r) => `${r.file}\0${r.rule}`));
    for (const d of diagnostics) {
      const file = relative(root, resolve(root, d.filename));
      if (!bad.has(`${file}\0${ruleName(d.code)}`)) continue;
      const span = d.labels?.[0]?.span;
      console.error(
        `${file}:${span?.line ?? 0}:${span?.column ?? 0} ${ruleName(d.code)}: ${d.message}`,
      );
    }
    console.error(
      `\nlint:promises: new promise findings (${regressions
        .map((r) => `${r.file} ${r.rule} ${r.allowed} -> ${r.now}`)
        .join(
          ", ",
        )}).\nAwait the promise, add .catch(), or mark a deliberate fire-and-forget with \`void\`.`,
    );
    process.exit(1);
  }
  if (improvements.length > 0) {
    console.log(
      `lint:promises: ${improvements.length} file/rule pairs are below the baseline; lower it with \`npm run lint:promises -- --update\`.`,
    );
  }
  console.log(`lint:promises: ${total} baselined findings, none new`);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
