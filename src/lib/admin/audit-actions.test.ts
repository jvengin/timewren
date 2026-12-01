import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_CHANGE_ACTIONS,
  ADMIN_VIEW_ACTIONS,
  isViewAction,
  SECURITY_AUDIT_ACTIONS,
} from "./audit-actions";

const ROOT = process.cwd();

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** String literals passed as the action to logAdminAction(db, adminId, action, …). */
function loggedActions(): Set<string> {
  const found = new Set<string>();
  const call =
    /logAdminAction\(\s*[^,]+,\s*[^,]+,\s*(?:"([a-z_]+)"|([^,]+?)\s*,)/g;
  for (const file of sourceFiles(join(ROOT, "src"))) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(call)) {
      if (m[1]) {
        found.add(m[1]);
        continue;
      }
      // A ternary, or a local `const name = … ? "a" : "b";`: collect the
      // literals it can take.
      const expr = (m[2] ?? "").trim();
      let source = expr;
      if (/^[a-zA-Z_]\w*$/.test(expr)) {
        const decl = new RegExp(`const ${expr}\\s*=([^;]+);`).exec(text);
        source = decl?.[1] ?? "";
      }
      for (const lit of source.matchAll(/"([a-z_]+)"/g)) found.add(lit[1]);
    }
  }
  return found;
}

describe("admin audit actions", () => {
  it("lists every action the server logs", () => {
    const listed = new Set<string>(ADMIN_AUDIT_ACTIONS);
    const unlisted = [...loggedActions()].filter((a) => !listed.has(a));
    expect(unlisted).toEqual([]);
  });

  it("lists no action that is never logged", () => {
    const logged = loggedActions();
    const stale = ADMIN_AUDIT_ACTIONS.filter((a) => !logged.has(a));
    expect(stale).toEqual([]);
  });

  it("splits changes and views by name", () => {
    expect(ADMIN_VIEW_ACTIONS.every(isViewAction)).toBe(true);
    expect(ADMIN_CHANGE_ACTIONS.some(isViewAction)).toBe(false);
  });

  it("only uses known actions in the security trail", () => {
    const listed = new Set<string>(ADMIN_AUDIT_ACTIONS);
    expect(SECURITY_AUDIT_ACTIONS.filter((a) => !listed.has(a))).toEqual([]);
  });

  it("has a da and en label for every action", () => {
    for (const lang of ["da", "en"]) {
      const catalog = JSON.parse(
        readFileSync(
          join(ROOT, "src/i18n/messages", lang, "adminActivity.json"),
          "utf8",
        ),
      ) as { actions: Record<string, string> };
      const missing = ADMIN_AUDIT_ACTIONS.filter((a) => !catalog.actions[a]);
      expect(missing, lang).toEqual([]);
    }
  });
});
