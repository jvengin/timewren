import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, unknown>();
type ChangeListener = (
  changes: Record<string, { newValue?: unknown }>,
  areaName: string,
) => void;
// The store registers one listener when it is imported; keep it for the tests
const changeListeners: ChangeListener[] = [];
/** The browser tells every view when storage changes somewhere else. */
const fireChanged = (value: unknown, areaName = "local") => {
  for (const listener of changeListeners) {
    listener({ extensionSettings: { newValue: value } }, areaName);
  }
};
vi.stubGlobal("chrome", {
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
    onChanged: {
      addListener: (listener: ChangeListener) => {
        changeListeners.push(listener);
      },
    },
  },
});

vi.mock("../config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../config")>()),
  resolveWebAppUrl: async () => "https://timetrack.dk",
}));

const { useSettingsStore } = await import("./settingsStore");

beforeEach(() => storage.clear());

describe("loadSettings", () => {
  it("fjerner newTabEnabled fra 2.8.x fra lageret og fra indstillingerne", async () => {
    storage.set("extensionSettings", {
      newTabEnabled: true,
      theme: "dark",
    });
    await useSettingsStore.getState().loadSettings();

    const saved = storage.get("extensionSettings") as Record<string, unknown>;
    expect(saved).toEqual({ theme: "dark" });
    expect(useSettingsStore.getState().settings).not.toHaveProperty(
      "newTabEnabled",
    );
    expect(useSettingsStore.getState().settings.theme).toBe("dark");
  });

  it("slår ikke ny fane til ud fra den gamle indstilling", async () => {
    storage.set("extensionSettings", { newTabEnabled: true });
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().settings.useAsNewTab).toBe(false);
  });

  it("skriver intet, når der ingen forældede nøgler er", async () => {
    const stored = { theme: "light" };
    storage.set("extensionSettings", stored);
    await useSettingsStore.getState().loadSettings();
    expect(storage.get("extensionSettings")).toBe(stored);
  });

  it("gemmer ikke den forældede nøgle igen, når en indstilling ændres", async () => {
    storage.set("extensionSettings", { newTabEnabled: true });
    await useSettingsStore.getState().loadSettings();
    await useSettingsStore.getState().updateSettings({ theme: "dark" });
    expect(storage.get("extensionSettings")).not.toHaveProperty(
      "newTabEnabled",
    );
  });
});

describe("en forældet oversigt", () => {
  const load = async (saved: Record<string, unknown>) => {
    storage.set("extensionSettings", saved);
    await useSettingsStore.getState().loadSettings();
  };
  const saved = () =>
    storage.get("extensionSettings") as Record<string, unknown>;

  it("skriver ikke useAsNewTab tilbage med den gamle værdi", async () => {
    // Oversigten er åben og har læst useAsNewTab: false ...
    await load({ theme: "light", useAsNewTab: false });
    // ... mens baggrunden gemmer valget, fordi tilladelsen blev givet (der
    // kom ingen besked om det til oversigten)
    storage.set("extensionSettings", { theme: "light", useAsNewTab: true });

    await useSettingsStore.getState().updateSettings({ theme: "dark" });

    expect(saved().theme).toBe("dark");
    expect(saved().useAsNewTab).toBe(true);
    expect(useSettingsStore.getState().settings.useAsNewTab).toBe(true);
  });

  it("skriver ikke en anden indstilling tilbage, som en anden visning har ændret", async () => {
    await load({ theme: "light", dailyGoalHours: 6 });
    storage.set("extensionSettings", { theme: "light", dailyGoalHours: 7 });
    await useSettingsStore.getState().updateSettings({ theme: "dark" });
    expect(saved().dailyGoalHours).toBe(7);
  });

  it("ændrer det, der skrives: den nye værdi vinder over lageret", async () => {
    await load({ useAsNewTab: false });
    storage.set("extensionSettings", { useAsNewTab: true });
    await useSettingsStore.getState().updateSettings({ useAsNewTab: false });
    expect(saved().useAsNewTab).toBe(false);
  });

  it("følger med, når indstillingerne ændres et andet sted (storage.onChanged)", async () => {
    await load({ theme: "light", useAsNewTab: false });
    expect(useSettingsStore.getState().settings.useAsNewTab).toBe(false);

    // Storage changes first, then the browser tells every view
    storage.set("extensionSettings", { theme: "light", useAsNewTab: true });
    fireChanged({ theme: "light", useAsNewTab: true });
    expect(useSettingsStore.getState().settings.useAsNewTab).toBe(true);

    // Og et skriv fra denne visning bevarer den nye værdi
    await useSettingsStore.getState().updateSettings({ theme: "dark" });
    expect(saved().useAsNewTab).toBe(true);
    expect(saved().theme).toBe("dark");
  });

  it("ignorerer ændringer i andre lagre, og når indstillingerne slettes", async () => {
    await load({ useAsNewTab: false });
    fireChanged({ useAsNewTab: true }, "sync");
    expect(useSettingsStore.getState().settings.useAsNewTab).toBe(false);
    fireChanged(undefined);
    expect(useSettingsStore.getState().settings.useAsNewTab).toBe(false);
  });

  it("tager ikke forældede nøgler med fra en ændring", async () => {
    await load({ theme: "light" });
    fireChanged({ theme: "dark", newTabEnabled: true });
    const settings = useSettingsStore.getState().settings;
    expect(settings.theme).toBe("dark");
    expect(settings).not.toHaveProperty("newTabEnabled");
  });
});
