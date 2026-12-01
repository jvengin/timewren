#!/usr/bin/env node
// SPDX-FileCopyrightText: 2025-present Mahope
// SPDX-License-Identifier: AGPL-3.0-only
//
// Bundles the scripts the production container runs into plain JavaScript, so
// the runtime image needs neither tsx nor the full production node_modules
// (#1356). The Next.js standalone output brings its own traced node_modules;
// these bundles bring everything else they import (drizzle-orm, postgres,
// dotenv and the src/lib modules migrate-safe.ts imports) inside the files.
//
//   node scripts/build-runtime-scripts.mjs [outDir]   (default build/runtime-scripts)
//
// The Dockerfile copies the output to /app/scripts/runtime/, and
// scripts/startup.sh runs scripts/runtime/migrate-safe.mjs from /app (the
// migrations folder is read relative to the working directory, ./drizzle).
// scripts/cron.mjs is already plain JavaScript with only node: imports, so it
// needs no bundle.
import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "rolldown";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

export const entries = {
  "migrate-safe": "scripts/migrate-safe.ts",
  migrate: "scripts/migrate.ts",
};

const builtins = new Set(builtinModules);

/** Node built-ins stay imports; everything else goes into the bundle. */
export function isExternal(id) {
  return id.startsWith("node:") || builtins.has(id);
}

export async function buildRuntimeScripts(
  outDir = resolve(root, "build/runtime-scripts"),
) {
  const input = Object.fromEntries(
    Object.entries(entries).map(([name, file]) => [name, resolve(root, file)]),
  );
  const result = await build({
    cwd: root,
    input,
    platform: "node",
    tsconfig: resolve(root, "tsconfig.json"),
    external: isExternal,
    logLevel: "warn",
    output: {
      dir: outDir,
      format: "esm",
      entryFileNames: "[name].mjs",
      // Dynamic imports (the report seed, the demo seed, set-org-plan) stay
      // separate chunks. They must: the seed CLIs and set-org-plan.ts start
      // their own CLI when import.meta.url equals process.argv[1], so inlined
      // into the entry file they would run on every migration.
      chunkFileNames: "chunks/[name]-[hash].mjs",
      // CommonJS dependencies (dotenv, postgres' cjs paths) call require()
      // for built-ins; ESM output has no require, so give them one.
      banner:
        'import { createRequire as __ttCreateRequire } from "node:module";\nconst require = __ttCreateRequire(import.meta.url);',
      sourcemap: false,
      minify: false,
    },
  });
  return { outDir, output: result.output };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const outDir = process.argv[2] ? resolve(process.argv[2]) : undefined;
  const { outDir: dir, output } = await buildRuntimeScripts(outDir);
  for (const file of output) {
    const size = file.type === "chunk" ? file.code.length : 0;
    console.log(`${dir}/${file.fileName} ${(size / 1024).toFixed(0)} KB`);
  }
}
