import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRuntimeScripts,
  entries,
  isExternal,
} from "./build-runtime-scripts.mjs";

// The runtime image has no node_modules outside the Next.js standalone output
// (#1356), so the bundles must not import any package at run time.
let outDir: string;
let files: Record<string, string>;
let chunks: {
  fileName: string;
  isEntry: boolean;
  imports: string[];
  dynamicImports: string[];
  moduleIds: string[];
}[];

// Relative paths with "/" on every OS: Rolldown's import metadata uses "/",
// while node:path.join would give backslashes on Windows.
function listFiles(dir: string, prefix = ""): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap(
    (d) => {
      const rel = prefix ? `${prefix}/${d.name}` : d.name;
      return d.isDirectory() ? listFiles(dir, rel) : [rel];
    },
  );
}

const normalize = (id: string) => id.replaceAll("\\", "/");
const root = normalize(resolve(__dirname, ".."));

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "tt-runtime-scripts-"));
  const { output } = await buildRuntimeScripts(outDir);
  chunks = output.flatMap((o) => (o.type === "chunk" ? [o] : []));
  files = Object.fromEntries(
    listFiles(outDir).map((f) => [f, readFileSync(join(outDir, f), "utf8")]),
  );
}, 60_000);

afterAll(() => rmSync(outDir, { recursive: true, force: true }));

describe("runtime script bundles", () => {
  it("writes one .mjs entry per script", () => {
    for (const name of Object.keys(entries)) {
      expect(files).toHaveProperty(`${name}.mjs`);
    }
  });

  it("imports only Node built-ins and its own chunks", () => {
    const builtins = new Set(builtinModules);
    const own = new Set(Object.keys(files));
    const imports = chunks.flatMap((c) => [...c.imports, ...c.dynamicImports]);
    expect(imports.length).toBeGreaterThan(0);
    const packages = imports.filter(
      (s) => !own.has(s) && !s.startsWith("node:") && !builtins.has(s),
    );
    expect(packages).toEqual([]);
  });

  it("keeps the self-starting CLI scripts out of the entry files", () => {
    // The seed CLIs and set-org-plan.ts run main() when import.meta.url equals
    // process.argv[1]; inside the entry file that would be true.
    for (const name of Object.keys(entries)) {
      expect(files[`${name}.mjs`]).not.toContain("import.meta.url === ");
    }
  });

  // The modules migrate-safe.ts loads with import(). Each must land in its own
  // chunk that the entry imports dynamically, or UNBLOCK_PLAN_EMAIL, the
  // report seed and SEED_DEMO_ORGS silently stop working. The scripts are read
  // from migrate-safe.ts itself, since the OSS export drops some of them.
  const localDynamicImports = [
    ...readFileSync(resolve(__dirname, "migrate-safe.ts"), "utf8").matchAll(
      /import\(\s*"\.\/([\w-]+)"\s*\)/g,
    ),
  ].map((m) => `scripts/${m[1]}.ts`);
  const dynamicModules = ["src/lib/reports/seed.ts", ...localDynamicImports];

  it("finds the CLI scripts migrate-safe.ts imports", () => {
    expect(localDynamicImports).toContain("scripts/set-org-plan.ts");
  });

  it.each(dynamicModules)("loads %s from a dynamic chunk", (module) => {
    const entry = chunks.find((c) => c.fileName === "migrate-safe.mjs");
    expect(entry).toBeDefined();
    const id = `${root}/${module}`;
    const holder = chunks.find((c) => c.moduleIds.map(normalize).includes(id));
    expect(holder, `${module} is missing from the bundle`).toBeDefined();
    expect(holder?.isEntry).toBe(false);
    expect(holder?.fileName.startsWith("chunks/")).toBe(true);
    expect(entry?.dynamicImports).toContain(holder?.fileName);
  });

  it("treats only built-ins as external", () => {
    expect(isExternal("node:fs")).toBe(true);
    expect(isExternal("crypto")).toBe(true);
    expect(isExternal("postgres")).toBe(false);
    expect(isExternal("drizzle-orm/migrator")).toBe(false);
    expect(isExternal("@/lib/db/schema")).toBe(false);
  });
});
