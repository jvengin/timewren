import { describe, expect, it } from "vitest";
import { signupWindowStart } from "./metric-definitions";

describe("signupWindowStart", () => {
  it("starts at Copenhagen midnight, counting today as day one", () => {
    // 00:30 on 29/11 in Copenhagen (winter time, UTC+1) is still 28/11 in UTC
    const now = new Date("2026-11-28T23:30:00Z");
    expect(signupWindowStart(1, now)).toEqual(new Date("2026-11-28T23:00:00Z"));
    expect(signupWindowStart(7, now)).toEqual(new Date("2026-11-22T23:00:00Z"));
  });

  it("follows summer time", () => {
    const now = new Date("2026-07-10T12:00:00Z");
    expect(signupWindowStart(30, now)).toEqual(
      new Date("2026-06-10T22:00:00Z"),
    );
  });

  it("treats zero or negative days as today", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    expect(signupWindowStart(0, now)).toEqual(signupWindowStart(1, now));
  });
});
