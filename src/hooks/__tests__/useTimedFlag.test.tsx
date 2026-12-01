// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTimedFlag } from "../useTimedFlag";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type Flag = ReturnType<typeof useTimedFlag>;

describe("useTimedFlag (kanbanens flyt-animation, #1360)", () => {
  let root: Root;
  let flag: Flag;

  function Probe() {
    flag = useTimedFlag(600);
    return null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe)));
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });

  it("slukker af sig selv efter vinduet", () => {
    expect(flag[0]).toBe(false);
    act(() => flag[1]());
    expect(flag[0]).toBe(true);
    act(() => {
      vi.advanceTimersByTime(599);
    });
    expect(flag[0]).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(flag[0]).toBe(false);
  });

  it("et nyt start forlænger vinduet fra sidste flyt", () => {
    act(() => flag[1]());
    act(() => {
      vi.advanceTimersByTime(400);
    });
    act(() => flag[1]());
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(flag[0]).toBe(true);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(flag[0]).toBe(false);
  });

  it("stop slukker med det samme og efterlader ingen timer", () => {
    act(() => flag[1]());
    act(() => flag[2]());
    expect(flag[0]).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
