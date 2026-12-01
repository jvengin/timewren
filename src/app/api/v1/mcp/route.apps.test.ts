import { beforeEach, describe, expect, it, vi } from "vitest";

// MCP Apps (#1357) gennem den rigtige mcp-handler: udvidelsen annonceres,
// værktøjerne peger på ui://-ressourcer, ressourcerne kan læses, og en klient
// der siger nej til UI'et får de samme værktøjer uden UI-metadata.
const caller = vi.hoisted(() => ({
  time: { list: vi.fn() },
  prepaid: { list: vi.fn() },
}));
const auth = vi.hoisted(() => ({ verifyMcpToken: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/api/mcp-auth", () => auth);
vi.mock("@/lib/trpc/routers/index", () => ({
  appRouter: { createCaller: () => caller },
}));

import { POST } from "./route";

const URL_MCP = "http://localhost/api/v1/mcp";
const UI = "io.modelcontextprotocol/ui";

async function rpc(
  method: string,
  params: Record<string, unknown> = {},
  sessionId?: string,
) {
  const res = await POST(
    new Request(URL_MCP, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
        authorization: "Bearer tk_live_test",
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const text = await res.text();
  const json = text.startsWith("{")
    ? text
    : text
        .split("\n")
        .find((l) => l.startsWith("data:"))
        ?.slice(5);
  return {
    status: res.status,
    body: json ? JSON.parse(json) : null,
    sessionId: res.headers.get("mcp-session-id") ?? undefined,
  };
}

function authAs(scopes: string[], clientId = "key-1") {
  auth.verifyMcpToken.mockResolvedValue({
    token: "tk_live_test",
    clientId,
    scopes,
    extra: { userId: "user-1", organizationId: "org-1" },
  });
}

type Tool = { name: string; _meta?: Record<string, unknown> };

describe("MCP Apps over HTTP", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authAs(["*"]);
  });

  it("initialize annoncerer UI-udvidelsen", async () => {
    const { body } = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {
        extensions: { [UI]: { mimeTypes: ["text/html;profile=mcp-app"] } },
      },
      clientInfo: { name: "test", version: "1.0.0" },
    });
    expect(body.result.capabilities.extensions[UI]).toEqual({
      mimeTypes: ["text/html;profile=mcp-app"],
    });
    expect(body.result.capabilities.resources).toBeDefined();
  });

  it("app-værktøjerne peger på deres ui://-ressource", async () => {
    const { body } = await rpc("tools/list");
    const tools = body.result.tools as Tool[];
    const week = tools.find((t) => t.name === "week_timesheet");
    const kk = tools.find((t) => t.name === "klippekort_status");
    expect(week?._meta?.ui).toMatchObject({
      resourceUri: "ui://timetrack/week-timesheet.html",
    });
    expect(week?._meta?.["ui/resourceUri"]).toBe(
      "ui://timetrack/week-timesheet.html",
    );
    expect(kk?._meta?.ui).toMatchObject({
      resourceUri: "ui://timetrack/klippekort-status.html",
    });
    // De øvrige værktøjer er uændrede.
    expect(tools.find((t) => t.name === "list_clients")?._meta).toBeUndefined();
  });

  it("en klient uden UI-udvidelsen får værktøjerne uden UI-metadata og ingen ressourcer", async () => {
    const meta = {
      "io.modelcontextprotocol/clientCapabilities": {},
    };
    const { body } = await rpc("tools/list", { _meta: meta });
    const tools = body.result.tools as Tool[];
    const week = tools.find((t) => t.name === "week_timesheet");
    expect(week).toBeDefined();
    expect(week?._meta?.ui).toBeUndefined();
    const res = await rpc("resources/list", { _meta: meta });
    expect(res.body.result?.resources ?? []).toEqual([]);
  });

  it("initialize-svaret følger forbindelsen, også ved to forbindelser med samme nøgle", async () => {
    const weekUi = (body: { result: { tools: Tool[] } }) =>
      body.result.tools.find((t) => t.name === "week_timesheet")?._meta?.ui;

    // Samme nøgle og bruger: først en tekstklient, så en UI-klient.
    const plain = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "plain", version: "1.0.0" },
    });
    const withUi = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {
        extensions: { [UI]: { mimeTypes: ["text/html;profile=mcp-app"] } },
      },
      clientInfo: { name: "host", version: "1.0.0" },
    });
    expect(plain.sessionId).toBeDefined();
    expect(withUi.sessionId).toBeDefined();
    expect(plain.sessionId).not.toBe(withUi.sessionId);

    // Tekstklienten får hverken UI-metadata eller ressourcer, selv om
    // UI-klienten initialiserede bagefter.
    const plainTools = await rpc("tools/list", {}, plain.sessionId);
    expect(
      (plainTools.body.result.tools as Tool[]).some(
        (t) => t.name === "week_timesheet",
      ),
    ).toBe(true);
    expect(weekUi(plainTools.body)).toBeUndefined();
    const plainRes = await rpc("resources/list", {}, plain.sessionId);
    expect(plainRes.body.result?.resources ?? []).toEqual([]);

    // UI-klienten beholder sine.
    const uiTools = await rpc("tools/list", {}, withUi.sessionId);
    expect(weekUi(uiTools.body)).toBeDefined();
    const uiRes = await rpc("resources/list", {}, withUi.sessionId);
    expect(uiRes.body.result.resources).toHaveLength(2);

    // Nejet bor i forbindelsen, ikke i processen: det gælder også for en
    // anden nøgle (eller en anden instans), der ser samme session-id.
    authAs(["*"], "key-2");
    const elsewhere = await rpc("tools/list", {}, plain.sessionId);
    expect(weekUi(elsewhere.body)).toBeUndefined();

    // Envelopen på selve beskeden vinder over session-id'et.
    const env = await rpc(
      "tools/list",
      {
        _meta: {
          "io.modelcontextprotocol/clientCapabilities": {
            extensions: { [UI]: { mimeTypes: ["text/html;profile=mcp-app"] } },
          },
        },
      },
      plain.sessionId,
    );
    expect(weekUi(env.body)).toBeDefined();
  });

  it("andre kald end initialize får intet session-id", async () => {
    const res = await rpc("tools/list");
    expect(res.sessionId).toBeUndefined();
  });

  it("resources/read leverer en selvstændig HTML-visning med brandets navn", async () => {
    const { body } = await rpc("resources/read", {
      uri: "ui://timetrack/week-timesheet.html",
    });
    const content = body.result.contents[0];
    expect(content.mimeType).toBe("text/html;profile=mcp-app");
    expect(content.text).toMatch(/^<!doctype html>/);
    expect(content.text).toContain('"view":"timesheet"');
    expect(content.text).not.toMatch(/<script[^>]+src=/);
    expect(content._meta.ui.csp.connectDomains).toEqual([]);
  });

  it("week_timesheet giver tekst og structuredContent for ugen", async () => {
    caller.time.list.mockResolvedValue({
      entries: [
        {
          id: "e1",
          description: "Møde",
          hours: "1.50",
          date: new Date("2026-11-24T00:00:00Z"),
          isBillable: true,
          isBilled: false,
          client: { name: "Bageriet" },
        },
      ],
      hasMore: false,
    });
    const { body } = await rpc("tools/call", {
      name: "week_timesheet",
      arguments: { week: "2026-11-26" },
    });
    expect(body.result.isError).toBeFalsy();
    expect(caller.time.list).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: "2026-11-22T23:00:00.000Z",
        endBefore: "2026-11-29T23:00:00.000Z",
        onlyOwn: true,
      }),
    );
    expect(body.result.content[0].text).toContain("Week 48 2026");
    expect(body.result.structuredContent.totalHours).toBe(1.5);
    expect(body.result.structuredContent.days[1].entries[0].clientName).toBe(
      "Bageriet",
    );
    expect(body.result.structuredContent.appLink).toContain(
      "/dashboard/time?range=custom&from=2026-11-23&to=2026-11-29",
    );
  });

  it("klippekort_status sorterer det mest akutte først", async () => {
    caller.prepaid.list.mockResolvedValue([
      { id: "p1", name: "40 timer", totalHours: "40", remainingHours: "30" },
      { id: "p2", name: "10 timer", totalHours: "10", remainingHours: "1.5" },
    ]);
    const { body } = await rpc("tools/call", {
      name: "klippekort_status",
      arguments: {},
    });
    expect(caller.prepaid.list).toHaveBeenCalledWith(
      expect.objectContaining({ activeOnly: true }),
    );
    const cards = body.result.structuredContent.cards;
    expect(cards.map((c: { id: string }) => c.id)).toEqual(["p2", "p1"]);
    expect(cards[0].level).toBe("low");
    expect(cards[0].appLink).toContain("/dashboard/klippekort/p2");
  });

  it("app-værktøjerne kræver samme læsescopes som listeværktøjerne", async () => {
    authAs(["clients:read"]);
    const week = await rpc("tools/call", {
      name: "week_timesheet",
      arguments: {},
    });
    expect(week.body.result.isError).toBe(true);
    expect(week.body.result.content[0].text).toContain("time:read");
    const kk = await rpc("tools/call", {
      name: "klippekort_status",
      arguments: {},
    });
    expect(kk.body.result.content[0].text).toContain("prepaid:read");
    expect(caller.time.list).not.toHaveBeenCalled();
    expect(caller.prepaid.list).not.toHaveBeenCalled();
  });

  it("en redigering fra visningen (update_time_entry) rammer time:write-vagten", async () => {
    authAs(["time:read"]);
    const { body } = await rpc("tools/call", {
      name: "update_time_entry",
      arguments: { id: "e1", hours: 2 },
    });
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain("time:write");
  });
});
