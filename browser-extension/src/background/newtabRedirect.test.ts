import { beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (...args: unknown[]) => void;
const listeners = new Map<string, Listener[]>();
const on = (name: string) => ({
  addListener: (fn: Listener) => {
    listeners.set(name, [...(listeners.get(name) ?? []), fn]);
  },
});
const fire = (name: string, ...args: unknown[]) => {
  for (const fn of listeners.get(name) ?? []) fn(...args);
};

const storage = new Map<string, unknown>();
let granted = true;
const update = vi.fn(async () => ({}));
const fireChanged = (value: unknown) =>
  fire(
    "storage.onChanged",
    { extensionSettings: { newValue: value } },
    "local",
  );

vi.stubGlobal("chrome", {
  runtime: { getURL: (path: string) => `chrome-extension://abc/${path}` },
  storage: {
    local: {
      get: async (keys: string[]) =>
        Object.fromEntries(
          keys.filter((k) => storage.has(k)).map((k) => [k, storage.get(k)]),
        ),
      set: async (items: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(items)) storage.set(k, v);
      },
    },
    onChanged: on("storage.onChanged"),
  },
  permissions: {
    contains: async () => granted,
    onAdded: on("permissions.onAdded"),
    onRemoved: on("permissions.onRemoved"),
  },
  tabs: {
    update,
    onCreated: on("tabs.onCreated"),
    onUpdated: on("tabs.onUpdated"),
    onRemoved: on("tabs.onRemoved"),
  },
});

storage.set("extensionSettings", { useAsNewTab: true });
const { registerNewTabRedirect } = await import("./newtabRedirect");
registerNewTabRedirect();

const DASHBOARD = "chrome-extension://abc/newtab.html";
const flush = () => new Promise((r) => setTimeout(r, 0));
const setSetting = (useAsNewTab: boolean) => fireChanged({ useAsNewTab });
const tab = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  incognito: false,
  ...extra,
});

beforeEach(async () => {
  update.mockClear();
  storage.set("extensionSettings", { useAsNewTab: true });
  granted = true;
  fire("permissions.onAdded");
  setSetting(true);
  await flush();
});

describe("ny fane til oversigten (baggrunden)", () => {
  it("sender en ny fane med browserens nye fane-side til oversigten", async () => {
    fire("tabs.onCreated", tab(1, { pendingUrl: "chrome://newtab/" }));
    await flush();
    expect(update).toHaveBeenCalledWith(1, { url: DASHBOARD });
  });

  it("gør intet, når valget er slået fra", async () => {
    setSetting(false);
    fire("tabs.onCreated", tab(2, { pendingUrl: "chrome://newtab/" }));
    await flush();
    expect(update).not.toHaveBeenCalled();
  });

  it("gør intet uden adgang til fanerne", async () => {
    granted = false;
    fire("permissions.onRemoved");
    await flush();
    fire("tabs.onCreated", tab(3, { pendingUrl: "chrome://newtab/" }));
    await flush();
    expect(update).not.toHaveBeenCalled();
  });

  it("rører ikke en fane åbnet fra et link", async () => {
    fire("tabs.onCreated", tab(4, { pendingUrl: "https://example.com/" }));
    await flush();
    expect(update).not.toHaveBeenCalled();
  });

  it("afgør en ny fane uden kendt adresse ved første indlæsning", async () => {
    fire("tabs.onCreated", tab(5, { url: "" }));
    await flush();
    expect(update).not.toHaveBeenCalled();
    fire(
      "tabs.onUpdated",
      5,
      { status: "loading", url: "about:newtab" },
      tab(5, { url: "about:newtab" }),
    );
    await flush();
    expect(update).toHaveBeenCalledWith(5, { url: DASHBOARD });

    // Senere indlæsninger af samme fane røres ikke
    update.mockClear();
    fire(
      "tabs.onUpdated",
      5,
      { status: "loading", url: "about:newtab" },
      tab(5, { url: "about:newtab" }),
    );
    await flush();
    expect(update).not.toHaveBeenCalled();
  });

  it("rører ikke en fane, der allerede var åben (genindlæsning)", async () => {
    fire(
      "tabs.onUpdated",
      6,
      { status: "loading", url: "chrome://newtab/" },
      tab(6, { url: "chrome://newtab/" }),
    );
    await flush();
    expect(update).not.toHaveBeenCalled();
  });

  it("rører ikke private faner", async () => {
    fire(
      "tabs.onCreated",
      tab(7, { incognito: true, pendingUrl: "chrome://newtab/" }),
    );
    await flush();
    expect(update).not.toHaveBeenCalled();
  });

  it("sender ikke oversigten videre til sig selv", async () => {
    fire("tabs.onCreated", tab(8, { pendingUrl: DASHBOARD }));
    await flush();
    expect(update).not.toHaveBeenCalled();
  });
});

describe("valget følger tilladelsen til fanerne", () => {
  it("gemmer valget, når tilladelsen gives (popup'en kan være lukket)", async () => {
    storage.set("extensionSettings", { theme: "dark", useAsNewTab: false });
    fire("permissions.onAdded", { permissions: ["tabs"] });
    await flush();
    expect(storage.get("extensionSettings")).toEqual({
      theme: "dark",
      useAsNewTab: true,
    });
  });

  it("slår valget fra, når tilladelsen trækkes tilbage", async () => {
    storage.set("extensionSettings", { theme: "dark", useAsNewTab: true });
    granted = false;
    fire("permissions.onRemoved", { permissions: ["tabs"] });
    await flush();
    expect(storage.get("extensionSettings")).toEqual({
      theme: "dark",
      useAsNewTab: false,
    });
  });

  it("opretter indstillingerne, hvis der ingen er gemt endnu", async () => {
    storage.delete("extensionSettings");
    fire("permissions.onAdded", { permissions: ["tabs"] });
    await flush();
    expect(storage.get("extensionSettings")).toEqual({ useAsNewTab: true });
  });

  it("rører ikke indstillingerne, når en anden tilladelse gives", async () => {
    storage.set("extensionSettings", { useAsNewTab: false });
    fire("permissions.onAdded", { origins: ["https://example.com/*"] });
    await flush();
    expect(storage.get("extensionSettings")).toEqual({ useAsNewTab: false });
  });
});
