import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Client components ("use client") must never reach a module that imports a
 * Node built-in (`node:*`) through their runtime imports. Turbopack fails the
 * production build on that ("the chunking context does not support external
 * modules"), and typecheck does not see it. #1375 hit this twice: org-audit
 * started reading the impersonation context (node:async_hooks), and two client
 * paths imported org-audit. This test walks the import graph from every client
 * file so the class is caught in the unit suite instead of in `next build`.
 *
 * Type-only imports are skipped; they are erased before bundling.
 */

const ROOT = resolve(__dirname, "../../..");
const SRC = join(ROOT, "src");

const IMPORT_RE =
  /^\s*(?:import|export)\s+(type\s+)?(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/gm;
const DYNAMIC_RE = /import\(\s*["']([^"']+)["']\s*\)/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (
      /\.(ts|tsx)$/.test(name) &&
      !/\.(test|dbtest|spec)\.tsx?$/.test(name)
    )
      out.push(full);
  }
  return out;
}

function resolveSpec(spec: string, from: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else return null;
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];
  for (const c of candidates) {
    try {
      if (statSync(c).isFile()) return c;
    } catch {
      // not this candidate
    }
  }
  return null;
}

type Parsed = { local: string[]; usesNodeBuiltin: boolean };
const parsed = new Map<string, Parsed>();

function parse(file: string): Parsed {
  const hit = parsed.get(file);
  if (hit) return hit;
  const text = readFileSync(file, "utf8");
  const local: string[] = [];
  let usesNodeBuiltin = false;
  for (const m of text.matchAll(IMPORT_RE)) {
    if (m[1]) continue; // import type / export type
    const spec = m[2];
    if (spec.startsWith("node:")) usesNodeBuiltin = true;
    const r = resolveSpec(spec, file);
    if (r) local.push(r);
  }
  for (const m of text.matchAll(DYNAMIC_RE)) {
    if (m[1].startsWith("node:")) usesNodeBuiltin = true;
    const r = resolveSpec(m[1], file);
    if (r) local.push(r);
  }
  const result = { local, usesNodeBuiltin };
  parsed.set(file, result);
  return result;
}

function isClient(file: string): boolean {
  const head = readFileSync(file, "utf8").slice(0, 300);
  return /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(
    head,
  );
}

function chainToNodeBuiltin(start: string): string[] | null {
  const prev = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (parse(file).usesNodeBuiltin) {
      const chain: string[] = [];
      let cur: string | null = file;
      while (cur) {
        chain.unshift(relative(ROOT, cur));
        cur = prev.get(cur) ?? null;
      }
      return chain;
    }
    for (const dep of parse(file).local) {
      if (!prev.has(dep)) {
        prev.set(dep, file);
        queue.push(dep);
      }
    }
  }
  return null;
}

describe("client/server boundary", () => {
  it("no client component reaches a module that imports a Node built-in", () => {
    const clients = walk(SRC).filter(isClient);
    expect(clients.length).toBeGreaterThan(50);
    const offenders = clients
      .map((c) => chainToNodeBuiltin(c))
      .filter((chain): chain is string[] => chain !== null)
      .map((chain) => chain.join(" -> "));
    expect(offenders).toEqual([]);
  });

  it("detects a client file that imports a server module", () => {
    // Guards the guard: org-audit reads the impersonation context, which
    // imports node:async_hooks, so a client importing it must be flagged.
    const orgAudit = join(SRC, "lib/org-audit.ts");
    const chain = chainToNodeBuiltin(orgAudit);
    expect(chain?.at(-1)).toBe("src/lib/admin/impersonation-context.ts");
  });
});
