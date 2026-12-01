#!/usr/bin/env node
// React Compiler coverage report (#1360).
//
//   node scripts/react-compiler-report.mjs [--mode infer|annotation] [--json out.json] [--list]
//
// Runs babel-plugin-react-compiler over every component and hook file in src/
// with the same options as next.config.ts and counts what it compiled and what
// it skipped. A skipped function ("bailout") is not a bug: the compiler leaves
// it exactly as written. The list shows where code breaks the Rules of React
// or uses something the compiler can't analyse yet, so it is the place to look
// before switching a component's memoisation over to the compiler.
//
// Uses Next.js' bundled Babel, so it needs no extra packages.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { summariseCompilerEvents } from "./react-compiler-report-lib.mjs";

const require = createRequire(import.meta.url);
const babel = require("next/dist/compiled/babel/core");
const syntaxTs = require("next/dist/compiled/babel/plugin-syntax-typescript");
const compilerPlugin = require("babel-plugin-react-compiler");

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
}

const mode = arg("--mode", "infer");
const jsonOut = arg("--json", null);
const list = process.argv.includes("--list");

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "__tests__") continue;
      yield* walk(path);
    } else if (
      /\.(tsx|ts)$/.test(entry.name) &&
      !/\.(test|spec)\.tsx?$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
    ) {
      yield path;
    }
  }
}

const events = [];
const started = performance.now();
let files = 0;
for (const file of walk(join(root, "src"))) {
  const source = readFileSync(file, "utf8");
  // Same shortcut as Next.js' infer mode: files without JSX or hooks are not
  // handed to the compiler at all.
  if (mode === "infer" && !/<[A-Za-z]|\buse[A-Z]/.test(source)) continue;
  files++;
  const rel = relative(root, file);
  try {
    babel.transformSync(source, {
      filename: file,
      babelrc: false,
      configFile: false,
      code: false,
      plugins: [
        [syntaxTs, { isTSX: file.endsWith(".tsx") }],
        [
          compilerPlugin,
          {
            target: "19",
            compilationMode: mode,
            panicThreshold: "none",
            logger: {
              logEvent(_filename, event) {
                events.push({ file: rel, event });
              },
            },
          },
        ],
      ],
    });
  } catch (error) {
    events.push({
      file: rel,
      event: { kind: "PipelineError", data: String(error?.message ?? error) },
    });
  }
}
const seconds = (performance.now() - started) / 1000;

const summary = summariseCompilerEvents(events);
console.log(
  `React Compiler (${mode}): ${files} files, ${summary.compiled} functions compiled, ` +
    `${summary.skipped} skipped in ${summary.filesWithSkips.length} files ` +
    `(${seconds.toFixed(1)} s)`,
);
for (const [reason, count] of summary.reasons) {
  console.log(`  ${String(count).padStart(4)}  ${reason}`);
}
if (list) {
  for (const { file, line, reason } of summary.skips) {
    console.log(`${file}:${line ?? "?"}  ${reason}`);
  }
}
if (jsonOut) {
  writeFileSync(
    jsonOut,
    `${JSON.stringify({ mode, files, seconds, ...summary }, null, 2)}\n`,
  );
}
