import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("OpenAPI instance branding", () => {
  it.each([
    ["timewren", "TimeWren"],
    ["timetrack", "TimeTrack"],
  ])("uses %s and the configured instance URLs", async (id, name) => {
    vi.stubEnv("NEXT_PUBLIC_BRAND", id);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.org");
    vi.stubEnv("NEXT_PUBLIC_MARKETING_URL", "https://example.org");
    vi.resetModules();
    const { buildOpenApiSpec } = await import("./openapi");
    const spec = buildOpenApiSpec();
    expect(spec.info.title).toBe(`${name} API`);
    expect(spec.info.contact.name).toBe(`${name} Support`);
    expect(spec.info.contact.url).toBe("https://example.org");
    expect(spec.servers[0].url).toBe("https://app.example.org");
  });
});

describe("OpenAPI account gate responses", () => {
  it("documents 403 on every operation and 402 on every write", async () => {
    const { buildOpenApiSpec } = await import("./openapi");
    const spec = buildOpenApiSpec();
    const paths = spec.paths as unknown as Record<
      string,
      Record<string, { responses: Record<string, unknown> }>
    >;
    let writes = 0;
    for (const [path, operations] of Object.entries(paths)) {
      for (const [method, op] of Object.entries(operations)) {
        expect(op.responses["403"], `${method} ${path}`).toBeDefined();
        if (["post", "put", "patch", "delete"].includes(method)) {
          writes++;
          expect(op.responses["402"], `${method} ${path}`).toEqual({
            $ref: "#/components/responses/SubscriptionRequired",
          });
        } else {
          expect(op.responses["402"], `${method} ${path}`).toBeUndefined();
        }
      }
    }
    expect(writes).toBeGreaterThan(10);
    const responses = spec.components.responses as Record<string, unknown>;
    expect(responses.SubscriptionRequired).toBeDefined();
    expect(responses.Forbidden).toBeDefined();
  });
});
