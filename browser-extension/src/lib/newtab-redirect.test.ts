import { describe, expect, it, vi } from "vitest";
import {
  isBrowserNewTabUrl,
  isNewTabSettingOn,
  newTabDecision,
  optInToNewTab,
} from "./newtab-redirect";

const DASHBOARD = "chrome-extension://abc/newtab.html";
const on = { enabled: true, incognito: false, dashboardUrl: DASHBOARD };

describe("isBrowserNewTabUrl", () => {
  it("kender browsernes egne nye faner", () => {
    for (const url of [
      "chrome://newtab/",
      "chrome://newtab",
      "chrome://new-tab-page/",
      "edge://newtab/",
      "about:newtab",
      "about:home",
      "chrome://vivaldi-webui/startpage",
      "vivaldi://startpage/",
      "brave://newtab/",
      "opera://startpage/",
      "CHROME://NEWTAB/",
    ]) {
      expect(isBrowserNewTabUrl(url), url).toBe(true);
    }
  });

  it("rører ikke andre adresser", () => {
    for (const url of [
      undefined,
      null,
      "",
      "about:blank",
      "https://www.google.com/",
      "https://timetrack.dk/dashboard",
      "chrome://new-tab-page-third-party/",
      "chrome://newtab/extra",
      "chrome://extensions/",
      "edge://settings/",
      "about:preferences",
      DASHBOARD,
    ]) {
      expect(isBrowserNewTabUrl(url), String(url)).toBe(false);
    }
  });
});

describe("newTabDecision", () => {
  it("sender browserens nye fane til oversigten, når valget er slået til", () => {
    expect(newTabDecision({ ...on, url: "chrome://newtab/" })).toBe("redirect");
    expect(newTabDecision({ ...on, url: "about:newtab" })).toBe("redirect");
  });

  it("gør intet, når valget er slået fra", () => {
    expect(
      newTabDecision({ ...on, enabled: false, url: "chrome://newtab/" }),
    ).toBe("ignore");
    expect(newTabDecision({ ...on, enabled: false, url: undefined })).toBe(
      "ignore",
    );
  });

  it("rører aldrig faner med en almindelig adresse (fx åbnet fra et link)", () => {
    expect(newTabDecision({ ...on, url: "https://example.com/" })).toBe(
      "ignore",
    );
    expect(newTabDecision({ ...on, url: "chrome://settings/" })).toBe("ignore");
  });

  it("sender aldrig oversigten videre til sig selv", () => {
    expect(newTabDecision({ ...on, url: DASHBOARD })).toBe("ignore");
    expect(newTabDecision({ ...on, url: `${DASHBOARD}#x` })).toBe("ignore");
  });

  it("rører ikke private faner", () => {
    expect(
      newTabDecision({ ...on, incognito: true, url: "chrome://newtab/" }),
    ).toBe("ignore");
  });

  it("venter, når adressen endnu ikke er kendt", () => {
    expect(newTabDecision({ ...on, url: undefined })).toBe("wait");
    expect(newTabDecision({ ...on, url: "" })).toBe("wait");
    expect(newTabDecision({ ...on, url: "about:blank" })).toBe("wait");
  });
});

describe("isNewTabSettingOn", () => {
  it("er kun slået til, når useAsNewTab er true", () => {
    expect(isNewTabSettingOn({ useAsNewTab: true })).toBe(true);
    expect(isNewTabSettingOn({ useAsNewTab: false })).toBe(false);
    expect(isNewTabSettingOn({ useAsNewTab: "true" })).toBe(false);
    // Den gamle indstilling fra 2.8.1 (slået til som standard) tæller ikke
    expect(isNewTabSettingOn({ newTabEnabled: true })).toBe(false);
    expect(isNewTabSettingOn(undefined)).toBe(false);
    expect(isNewTabSettingOn(null)).toBe(false);
  });
});

describe("optInToNewTab", () => {
  it("gemmer først valget, når brugeren har sagt ja", async () => {
    const order: string[] = [];
    let answer: (granted: boolean) => void = () => {};
    const save = vi.fn(async () => {
      order.push("save");
    });
    const pending = optInToNewTab({
      request: () => {
        order.push("request");
        return new Promise<boolean>((resolve) => {
          answer = resolve;
        });
      },
      save,
    });
    // Browseren spørger endnu: der er intet gemt
    await Promise.resolve();
    expect(save).not.toHaveBeenCalled();
    answer(true);
    expect(await pending).toBe(true);
    expect(order).toEqual(["request", "save"]);
  });

  it("kalder request med det samme, så det hører til brugerens klik", () => {
    const request = vi.fn(async () => true);
    void optInToNewTab({ request, save: async () => {} });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("gemmer intet, når brugeren siger nej", async () => {
    const save = vi.fn(async () => {});
    expect(await optInToNewTab({ request: async () => false, save })).toBe(
      false,
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("tæller en fejl som et nej (Firefox kaster uden for et klik)", async () => {
    const save = vi.fn(async () => {});
    const thrown = () => {
      throw new Error(
        "permissions.request may only be called from a user input handler",
      );
    };
    expect(await optInToNewTab({ request: thrown, save })).toBe(false);
    expect(
      await optInToNewTab({
        request: () => Promise.reject(new Error("x")),
        save,
      }),
    ).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });
});
