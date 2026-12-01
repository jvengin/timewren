import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MCP_TOOL_SCOPES } from "./mcp-scopes";

/**
 * Vagt: ingen /api/v1-handler må gå uden om kontoadgangen (account-gate.ts).
 * Den håndhæves i authenticateApiKey ud fra HTTP-metoden, så hver handler
 * skal kalde `authenticateApiKey(request)` med sin egen request. Offentlige
 * dokumentationsruter og MCP (egen auth-sti) står på en eksplicit liste.
 */
const V1 = resolve(__dirname, "../../app/api/v1");

// Kræver ingen nøgle: dokumentation, der også ligger offentligt.
const PUBLIC_ROUTES = new Set([
  "docs/route.ts",
  "llms.txt/route.ts",
  "openapi.json/route.ts",
]);
const MCP_ROUTE = "mcp/route.ts";

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return routeFiles(path);
    return name === "route.ts" ? [path] : [];
  });
}

/** Kildetekst uden kommentarer, så en udkommenteret kontrol ikke tæller. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/**
 * Handlerens første kald er `const auth = await authenticateApiKey(request)`
 * på requesten selv, fulgt af `if ("error" in auth) return auth.error;`.
 * Intet andet await før det, og ingen betingelse rundt om det.
 */
function gatesFirst(body: string): boolean {
  const gate =
    /\n {2}const (\w+) = await authenticateApiKey\(request\);\s*\n {2}if \("error" in \1\) return \1\.error;/;
  const match = gate.exec(body);
  if (!match) return false;
  return body.indexOf("await ") === match.index + match[0].indexOf("await ");
}

/** Eksporterede HTTP-handlere og deres kildetekst (frem til næste export). */
function handlers(raw: string): Array<{ method: string; body: string }> {
  const source = stripComments(raw);
  const found: Array<{ method: string; body: string }> = [];
  const re = new RegExp(
    `export\\s+(?:async\\s+)?(?:function|const)\\s+(${METHODS.join("|")})\\b`,
    "g",
  );
  for (const m of source.matchAll(re)) {
    const start = m.index ?? 0;
    const next = source.indexOf("\nexport ", start + 1);
    found.push({
      method: m[1],
      body: source.slice(start, next === -1 ? undefined : next),
    });
  }
  return found;
}

function reExportedMethods(source: string): string[] {
  return [...source.matchAll(/export\s*\{([^}]*)\}/g)].flatMap((m) =>
    [...m[1].matchAll(/as\s+(\w+)/g)]
      .map((a) => a[1])
      .filter((name) => (METHODS as readonly string[]).includes(name)),
  );
}

const files = routeFiles(V1).map((path) => ({
  rel: relative(V1, path).split("\\").join("/"),
  source: readFileSync(path, "utf8"),
}));

describe("vagten selv (den skal kunne finde noget)", () => {
  const handler = (body: string) =>
    handlers(
      `export async function POST(request: NextRequest) {\n${body}}\n`,
    )[0].body;
  const gate =
    '  const auth = await authenticateApiKey(request);\n  if ("error" in auth) return auth.error;\n';

  it("godkender kontrollen som første kald", () => {
    expect(gatesFirst(handler(`${gate}  await doWrite();\n`))).toBe(true);
  });

  it("afviser udkommenteret, betinget, forfalsket eller sen kontrol", () => {
    for (const body of [
      `  // ${gate.trim()}\n  await doWrite();\n`,
      `  if (x) {\n  ${gate}  }\n  await doWrite();\n`,
      '  const auth = await authenticateApiKey(new NextRequest(url));\n  if ("error" in auth) return auth.error;\n',
      `  await doWrite();\n${gate}`,
      "  await doWrite();\n",
    ]) {
      expect(gatesFirst(handler(body)), body).toBe(false);
    }
  });
});

describe("/api/v1: kontoadgang i alle handlere", () => {
  it("finder ruterne", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("ingen skrive-handler omgår authenticateApiKey(request)", () => {
    const missing: string[] = [];
    let writes = 0;
    for (const { rel, source } of files) {
      if (rel === MCP_ROUTE) continue;
      for (const { method, body } of handlers(source)) {
        if (!WRITE_METHODS.has(method)) continue;
        writes++;
        if (!gatesFirst(body)) {
          missing.push(`${method} ${rel}`);
        }
      }
    }
    expect(writes).toBeGreaterThan(20);
    expect(missing).toEqual([]);
  });

  it("alle nøgle-ruter kalder authenticateApiKey, også GET (modulkravet)", () => {
    const missing: string[] = [];
    for (const { rel, source } of files) {
      if (rel === MCP_ROUTE || PUBLIC_ROUTES.has(rel)) continue;
      for (const { method, body } of handlers(source)) {
        if (!gatesFirst(body)) {
          missing.push(`${method} ${rel}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("offentlige ruter har ingen skrive-handlere", () => {
    for (const { rel, source } of files) {
      if (!PUBLIC_ROUTES.has(rel)) continue;
      for (const { method } of handlers(source)) {
        expect(WRITE_METHODS.has(method), `${method} ${rel}`).toBe(false);
      }
    }
  });

  it("handlere eksporteres kun som funktioner (ellers ser vagten dem ikke)", () => {
    for (const { rel, source } of files) {
      if (rel === MCP_ROUTE) continue;
      expect(reExportedMethods(source), rel).toEqual([]);
    }
  });

  it("MCP: nøglen gennem verifyMcpToken, modul-afvisning før protokollen", () => {
    const mcp = files.find((f) => f.rel === MCP_ROUTE)?.source ?? "";
    expect(mcp).toMatch(/withMcpAuth\(gatedHandler,\s*verifyMcpToken/);
    expect(mcp).toContain("extra.accessDenied");
    expect(mcp).toContain("guardToolScopes(server)");
    const auth = readFileSync(resolve(__dirname, "mcp-auth.ts"), "utf8");
    expect(auth).toContain("checkApiAccountAccess(");
  });

  it("MCP: alle værktøjer der kan skrive, kræver write (og dermed abonnement)", () => {
    const mcp = files.find((f) => f.rel === MCP_ROUTE)?.source ?? "";
    const chunks = mcp.split(/registerTool\(\s*"/).slice(1);
    expect(chunks.length).toBeGreaterThan(5);
    for (const chunk of chunks) {
      const name = chunk.slice(0, chunk.indexOf('"'));
      if (/readOnlyHint:\s*false/.test(chunk)) {
        expect(MCP_TOOL_SCOPES[name]?.permission, name).toBe("write");
      }
    }
  });
});
