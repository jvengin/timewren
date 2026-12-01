// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildKlippekortStatus } from "./klippekort-status";
import { renderAppView, viewPalette } from "./views";
import { buildWeekTimesheet } from "./week-timesheet";

// Visningens script kørt mod en simuleret vært: alt hvad scriptet sender med
// postMessage fanges, og værtens svar og notifikationer sendes som
// message-events med window.parent som afsender (SEP-1865).
type Msg = {
  jsonrpc: string;
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
};
let sent: Msg[] = [];

function load(html: string) {
  const config =
    /<script type="application\/json" id="mcp-app-config">([\s\S]*?)<\/script>/.exec(
      html,
    )?.[1];
  const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1];
  if (!config || !script) throw new Error("view mangler config eller script");
  document.body.innerHTML = `<main id="app"></main><script type="application/json" id="mcp-app-config">${config}</script>`;
  // Hver visning lytter på window; fjern lytterne igen efter testen.
  const add = window.addEventListener.bind(window);
  const spy = vi.spyOn(window, "addEventListener").mockImplementation(((
    type: string,
    fn: EventListener,
  ) => {
    listeners.push([type, fn]);
    add(type, fn);
  }) as typeof window.addEventListener);
  new Function(script)();
  spy.mockRestore();
}
const listeners: [string, EventListener][] = [];

function host(data: Omit<Msg, "jsonrpc"> & { result?: unknown }) {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { jsonrpc: "2.0", ...data },
      source: window.parent as unknown as Window,
    }),
  );
}

async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

function lastRequest(method: string) {
  return [...sent].reverse().find((m) => m.method === method);
}

async function initialize(locale = "da-DK", serverTools = true) {
  const init = lastRequest("ui/initialize");
  expect(init?.id).toBeDefined();
  host({
    id: init?.id,
    result: {
      protocolVersion: "2026-01-26",
      hostContext: { locale, theme: "dark" },
      hostCapabilities: serverTools ? { serverTools: {} } : {},
    },
  });
  await flush();
}

const app = () => document.getElementById("app") as HTMLElement;

beforeEach(() => {
  sent = [];
  vi.spyOn(window.parent, "postMessage").mockImplementation(((m: Msg) => {
    sent.push(m);
  }) as typeof window.postMessage);
});
afterEach(() => {
  for (const [type, fn] of listeners.splice(0))
    window.removeEventListener(type, fn);
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-theme");
});

const sheet = () =>
  buildWeekTimesheet(
    [
      {
        id: "e1",
        hours: "1.5",
        date: "2026-11-24",
        description: '<img src=x onerror="alert(1)">',
        client: { name: "Bageriet" },
        isBillable: true,
      },
      {
        id: "e2",
        hours: "2",
        date: "2026-11-25",
        description: "Faktureret",
        isBilled: true,
      },
    ],
    "2026-11-23",
  );

describe("ugeseddel-visningen", () => {
  it("initialiserer med værten og bruger dens sprog og tema", async () => {
    load(renderAppView("timesheet", "timetrack"));
    expect(sent[0]).toMatchObject({
      method: "ui/initialize",
      params: { protocolVersion: "2026-01-26" },
    });
    await initialize();
    expect(lastRequest("ui/notifications/initialized")).toBeDefined();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.lang).toBe("da");
    expect(app().textContent).toContain("Venter på værktøjets resultat");
  });

  it("tegner værktøjets resultat og viser data som tekst, aldrig HTML", async () => {
    load(renderAppView("timesheet", "timetrack"));
    await initialize();
    host({
      method: "ui/notifications/tool-result",
      params: { structuredContent: sheet() },
    });
    expect(app().textContent).toContain("Uge 48, 2026");
    expect(app().textContent).toContain("Bageriet");
    expect(app().textContent).toContain("3,50 t");
    expect(app().querySelector("img")).toBeNull();
    expect(app().textContent).toContain('<img src=x onerror="alert(1)">');
  });

  it("redigering kalder update_time_entry via værten og genindlæser ugen", async () => {
    load(renderAppView("timesheet", "timetrack"));
    await initialize();
    host({
      method: "ui/notifications/tool-result",
      params: { structuredContent: sheet() },
    });
    const editButtons = [...app().querySelectorAll("button")].filter(
      (b) => b.textContent === "Ret",
    );
    expect(editButtons).toHaveLength(2);
    // Den fakturerede post er låst.
    expect(editButtons[1].disabled).toBe(true);
    editButtons[0].click();
    const hours = app().querySelector(
      'input[type="number"]',
    ) as HTMLInputElement;
    hours.value = "2,25";
    (app().querySelector("form") as HTMLFormElement).dispatchEvent(
      new Event("submit", { cancelable: true }),
    );
    const call = lastRequest("tools/call");
    expect(call?.params).toEqual({
      name: "update_time_entry",
      arguments: { id: "e1", hours: 2.25 },
    });
    host({ id: call?.id, result: { content: [{ type: "text", text: "{}" }] } });
    await flush();
    expect(lastRequest("ui/update-model-context")).toBeDefined();
    const reload = lastRequest("tools/call");
    expect(reload?.params).toEqual({
      name: "week_timesheet",
      arguments: { week: "2026-11-23" },
    });
    host({ id: reload?.id, result: { structuredContent: sheet() } });
    await flush();
    expect(app().textContent).toContain("Gemt");
  });

  it("en ren tekstrettelse sender ikke timerne, og uændret sender intet", async () => {
    load(renderAppView("timesheet", "timetrack"));
    await initialize();
    host({
      method: "ui/notifications/tool-result",
      params: { structuredContent: sheet() },
    });
    const edit = () =>
      [...app().querySelectorAll("button")]
        .find((b) => b.textContent === "Ret")
        ?.click();
    const submit = () =>
      (app().querySelector("form") as HTMLFormElement).dispatchEvent(
        new Event("submit", { cancelable: true }),
      );
    edit();
    const hours = app().querySelector(
      'input[type="number"]',
    ) as HTMLInputElement;
    // Browserens trinvalidering må ikke afvise kvarter og hele minutter.
    expect(hours.step).toBe("any");
    expect(hours.min).toBe("0.01");
    for (const v of ["1.5", "1.25", "1.26", "0.01"]) {
      hours.value = v;
      expect([v, hours.checkValidity()]).toEqual([v, true]);
    }
    hours.value = "1.5";
    submit();
    expect(lastRequest("tools/call")).toBeUndefined();
    edit();
    (app().querySelector('input[type="text"]') as HTMLInputElement).value =
      "Ny tekst";
    submit();
    expect(lastRequest("tools/call")?.params).toEqual({
      name: "update_time_entry",
      arguments: { id: "e1", description: "Ny tekst" },
    });
  });

  it("viser serverens afvisning (fx manglende scope) uden at gemme", async () => {
    load(renderAppView("timesheet", "timetrack"));
    await initialize("en-GB");
    host({
      method: "ui/notifications/tool-result",
      params: { structuredContent: sheet() },
    });
    [...app().querySelectorAll("button")]
      .find((b) => b.textContent === "Edit")
      ?.click();
    (app().querySelector('input[type="text"]') as HTMLInputElement).value =
      "Ny tekst";
    (app().querySelector("form") as HTMLFormElement).dispatchEvent(
      new Event("submit", { cancelable: true }),
    );
    const call = lastRequest("tools/call");
    host({
      id: call?.id,
      result: {
        isError: true,
        content: [
          {
            type: "text",
            text: "Forbidden: missing required scope time:write.",
          },
        ],
      },
    });
    await flush();
    expect(app().querySelector('[role="alert"]')?.textContent).toContain(
      "missing required scope time:write",
    );
    expect(lastRequest("tools/call")?.id).toBe(call?.id);
  });

  it("slår redigering og ugeskift fra, når værten ikke videresender tools/call", async () => {
    load(renderAppView("timesheet", "timetrack"));
    await initialize("da-DK", false);
    host({
      method: "ui/notifications/tool-result",
      params: { structuredContent: sheet() },
    });
    const edit = [...app().querySelectorAll("button")].find(
      (b) => b.textContent === "Ret",
    );
    expect(edit?.disabled).toBe(true);
  });

  it("ignorerer beskeder fra andre end værten", async () => {
    load(renderAppView("timesheet", "timetrack"));
    await initialize();
    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          jsonrpc: "2.0",
          method: "ui/notifications/tool-result",
          params: { structuredContent: sheet() },
        },
        source: null,
      }),
    );
    expect(app().textContent).not.toContain("Uge 48");
  });
});

describe("klippekort-visningen", () => {
  it("viser målere og beder samtalen om en fakturakladde", async () => {
    load(renderAppView("klippekort", "timewren"));
    await initialize();
    const status = buildKlippekortStatus([
      {
        id: "p1",
        name: "20 timer",
        clientId: "c1",
        client: { name: "Bageriet" },
        totalHours: "20",
        remainingHours: "3",
      },
    ]);
    host({
      method: "ui/notifications/tool-result",
      params: { structuredContent: status },
    });
    const meter = app().querySelector('[role="meter"]');
    expect(meter?.getAttribute("aria-valuenow")).toBe("15");
    expect(app().textContent).toContain("Lav saldo");
    expect(app().textContent).toContain("Fyld op i TimeWren");
    [...app().querySelectorAll("button")]
      .find((b) => b.textContent === "Lav fakturakladde")
      ?.click();
    const msg = lastRequest("ui/message");
    expect(msg?.params).toMatchObject({ role: "user" });
    expect(JSON.stringify(msg?.params)).toContain("Bageriet");
    expect(JSON.stringify(msg?.params)).toContain("dryRun");
  });
});

describe("brand", () => {
  it("bruger brandets navn og farver", () => {
    const tw = renderAppView("klippekort", "timewren");
    const tt = renderAppView("klippekort", "timetrack");
    expect(tw).toContain("<title>TimeWren</title>");
    expect(tw).toContain(viewPalette("timewren").light.accent);
    expect(tt).toContain("<title>TimeTrack</title>");
    expect(tt).toContain("--accent:#1E5B47");
  });

  it("TimeTrack Cloud indlejrer kun cloud-sprogene", () => {
    const tt = renderAppView("timesheet", "timetrack");
    const cfg = JSON.parse(
      /id="mcp-app-config">([\s\S]*?)<\/script>/.exec(tt)?.[1] ?? "{}",
    );
    expect(cfg.locales).toEqual(["da", "en", "de", "es"]);
    expect(cfg.messages.de.timesheet.save).toBeTruthy();
  });

  it("JSON-konfigurationen kan ikke lukke script-tagget", () => {
    const html = renderAppView("timesheet", "timetrack");
    const cfg =
      /id="mcp-app-config">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
    expect(cfg).not.toContain("<");
  });
});
