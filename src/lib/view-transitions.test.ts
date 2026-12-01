import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
vi.mock("react", () => ({
  startTransition: (scope: () => void) => {
    calls.push("start");
    scope();
    calls.push("end");
  },
  addTransitionType: (type: string) => {
    calls.push(`type:${type}`);
  },
}));

const {
  CALENDAR_NEXT,
  CALENDAR_PREV,
  VT_CALENDAR_SLIDE,
  calendarNavigationType,
  kanbanCardTransitionName,
  transitionWithType,
} = await import("./view-transitions");

beforeEach(() => {
  calls.length = 0;
});

describe("calendarNavigationType", () => {
  it("slides forward for a later date and back for an earlier one", () => {
    const monday = new Date(2026, 10, 23);
    const nextMonday = new Date(2026, 10, 30);
    expect(calendarNavigationType(monday, nextMonday)).toBe(CALENDAR_NEXT);
    expect(calendarNavigationType(nextMonday, monday)).toBe(CALENDAR_PREV);
  });

  it("does not animate when the date stays the same (Today on today)", () => {
    const a = new Date(2026, 10, 28);
    expect(calendarNavigationType(a, new Date(a))).toBeNull();
  });

  it("maps both directions to a CSS class and everything else to none", () => {
    expect(VT_CALENDAR_SLIDE[CALENDAR_NEXT]).not.toBe(
      VT_CALENDAR_SLIDE[CALENDAR_PREV],
    );
    expect(VT_CALENDAR_SLIDE.default).toBe("none");
  });
});

describe("transitionWithType", () => {
  it("adds the type inside the transition, before the update", () => {
    transitionWithType(CALENDAR_NEXT, () => calls.push("update"));
    expect(calls).toEqual(["start", `type:${CALENDAR_NEXT}`, "update", "end"]);
  });

  it("runs the update as a plain transition without a type", () => {
    transitionWithType(null, () => calls.push("update"));
    expect(calls).toEqual(["start", "update", "end"]);
  });
});

describe("kanbanCardTransitionName", () => {
  it("keeps UUIDs and replaces characters a CSS ident can't hold", () => {
    expect(kanbanCardTransitionName("3f2a-9c_x")).toBe("tt-task-3f2a-9c_x");
    expect(kanbanCardTransitionName("a b/c:d")).toBe("tt-task-a_b_c_d");
  });
});
