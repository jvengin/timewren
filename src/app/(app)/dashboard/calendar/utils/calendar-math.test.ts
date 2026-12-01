import { describe, expect, it } from "vitest";
import {
  calendarDateRange,
  stepCalendarDate,
  toLocalDateStr,
} from "./calendar-math";

describe("calendarDateRange", () => {
  it("covers Monday to Sunday in week view, whatever day is selected", () => {
    // Sunday 29 November 2026 belongs to the week starting Monday the 23rd.
    const { start, end } = calendarDateRange(
      new Date(2026, 10, 29, 15),
      "week",
    );
    expect(toLocalDateStr(start)).toBe("2026-11-23");
    expect(toLocalDateStr(end)).toBe("2026-11-29");
    expect(start.getHours()).toBe(0);
    expect([end.getHours(), end.getMinutes()]).toEqual([23, 59]);
  });

  it("covers the whole selected day in day view", () => {
    const { start, end } = calendarDateRange(new Date(2026, 10, 25, 9), "day");
    expect(toLocalDateStr(start)).toBe("2026-11-25");
    expect(toLocalDateStr(end)).toBe("2026-11-25");
    expect(start.getHours()).toBe(0);
    expect(end.getHours()).toBe(23);
  });
});

describe("stepCalendarDate", () => {
  const wed = new Date(2026, 10, 25);

  it("steps a week in week view and a day in day view", () => {
    expect(toLocalDateStr(stepCalendarDate(wed, "week", 1))).toBe("2026-12-02");
    expect(toLocalDateStr(stepCalendarDate(wed, "week", -1))).toBe(
      "2026-11-18",
    );
    expect(toLocalDateStr(stepCalendarDate(wed, "day", -1))).toBe("2026-11-24");
  });

  it("does not mutate the date it starts from", () => {
    stepCalendarDate(wed, "week", 1);
    expect(toLocalDateStr(wed)).toBe("2026-11-25");
  });

  it("lands on the neighbouring week across the DST change", () => {
    // Denmark leaves summer time on Sunday 25 October 2026.
    const before = new Date(2026, 9, 21);
    const range = calendarDateRange(
      stepCalendarDate(before, "week", 1),
      "week",
    );
    expect(toLocalDateStr(range.start)).toBe("2026-10-26");
  });
});
