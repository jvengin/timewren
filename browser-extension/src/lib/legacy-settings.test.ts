import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, unknown>();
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
  },
});

const { removeLegacySettings, withoutLegacySettings } = await import(
  "./legacy-settings"
);

beforeEach(() => storage.clear());

describe("withoutLegacySettings", () => {
  it("fjerner newTabEnabled fra 2.8.x og beholder resten", () => {
    const stored = { newTabEnabled: true, theme: "dark", useAsNewTab: false };
    expect(withoutLegacySettings(stored)).toEqual({
      theme: "dark",
      useAsNewTab: false,
    });
    // Originalen er uændret
    expect(stored.newTabEnabled).toBe(true);
  });

  it("fjerner også en newTabEnabled, der er slået fra", () => {
    expect(withoutLegacySettings({ newTabEnabled: false })).toEqual({});
  });

  it("giver null, når der ikke er noget at fjerne", () => {
    expect(withoutLegacySettings({ theme: "dark" })).toBeNull();
    expect(withoutLegacySettings({})).toBeNull();
  });
});

describe("removeLegacySettings", () => {
  it("fjerner den forældede nøgle fra de gemte indstillinger", async () => {
    storage.set("extensionSettings", { newTabEnabled: true, theme: "dark" });
    await removeLegacySettings();
    expect(storage.get("extensionSettings")).toEqual({ theme: "dark" });
  });

  it("skriver ikke, når der intet er at fjerne", async () => {
    await removeLegacySettings();
    expect(storage.has("extensionSettings")).toBe(false);
    storage.set("extensionSettings", { theme: "dark" });
    await removeLegacySettings();
    expect(storage.get("extensionSettings")).toEqual({ theme: "dark" });
  });
});
