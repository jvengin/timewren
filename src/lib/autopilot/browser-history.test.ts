import { describe, expect, it } from "vitest";
import {
  browserActivityForDay,
  parseBrowserHistory,
  visitsToActivity,
} from "./browser-history";

const at = (iso: string) => new Date(iso);
const usec = (iso: string) => at(iso).getTime() * 1000;

describe("parseBrowserHistory", () => {
  it("læser Google Takeout BrowserHistory.json", () => {
    const visits = parseBrowserHistory({
      "Browser History": [
        {
          title: "PR #12 · acme/web",
          url: "https://github.com/acme/web/pull/12",
          time_usec: usec("2026-11-27T08:00:00Z"),
        },
        { title: "uden url", time_usec: usec("2026-11-27T08:01:00Z") },
      ],
    });
    expect(visits).toEqual([
      {
        url: "https://github.com/acme/web/pull/12",
        title: "PR #12 · acme/web",
        time: at("2026-11-27T08:00:00Z"),
        end: undefined,
      },
    ]);
  });

  it("læser en simpel liste med ISO-tid og sluttid", () => {
    const visits = parseBrowserHistory([
      {
        url: "https://figma.com/file/x",
        start: "2026-11-27T09:00:00Z",
        end: "2026-11-27T09:40:00Z",
      },
      { url: "https://x.example", time: "ikke en dato" },
    ]);
    expect(visits).toHaveLength(1);
    expect(visits[0].end).toEqual(at("2026-11-27T09:40:00Z"));
  });

  it("giver en tom liste for ukendte formater", () => {
    expect(parseBrowserHistory({ foo: 1 })).toEqual([]);
    expect(parseBrowserHistory(null)).toEqual([]);
  });
});

describe("visitsToActivity", () => {
  it("slår besøg på samme domæne sammen og lader et besøg vare til det næste", () => {
    const blocks = visitsToActivity([
      {
        url: "https://github.com/acme/web/pull/12",
        title: "PR #12",
        time: at("2026-11-27T08:00:00Z"),
      },
      {
        url: "https://www.github.com/acme/web/pull/12/files",
        title: "PR #12",
        time: at("2026-11-27T08:10:00Z"),
      },
      {
        url: "https://mail.example/inbox",
        title: "Indbakke",
        time: at("2026-11-27T08:20:00Z"),
      },
      { url: "chrome://settings", time: at("2026-11-27T08:21:00Z") },
    ]);
    expect(blocks).toEqual([
      {
        source: "browser",
        label: "github.com",
        title: "PR #12",
        start: at("2026-11-27T08:00:00Z"),
        end: at("2026-11-27T08:20:00Z"),
      },
      {
        // Sidste besøg: højst 15 min
        source: "browser",
        label: "mail.example",
        title: "Indbakke",
        start: at("2026-11-27T08:20:00Z"),
        end: at("2026-11-27T08:35:00Z"),
      },
    ]);
  });

  it("dropper blokke under et minut", () => {
    const blocks = visitsToActivity([
      { url: "https://a.example", time: at("2026-11-27T08:00:00Z") },
      { url: "https://b.example", time: at("2026-11-27T08:00:30Z") },
    ]);
    expect(blocks.map((b) => b.label)).toEqual(["b.example"]);
  });
});

describe("browserActivityForDay", () => {
  it("tager kun besøg, der kan røre dagen", () => {
    const blocks = browserActivityForDay(
      [
        { url: "https://old.example", time: at("2026-11-20T10:00:00Z") },
        { url: "https://day.example", time: at("2026-11-27T10:00:00Z") },
      ],
      "2026-11-27",
    );
    expect(blocks.map((b) => b.label)).toEqual(["day.example"]);
  });
});
