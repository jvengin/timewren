// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ActivityPicker,
  initialTimerActivity,
} from "@/lib/activity-types/allowed";
import {
  lastActivityFor,
  useActivityPreferencesStore,
} from "@/stores/activityPreferencesStore";
import { useTimerStore } from "@/stores/timerStore";

/**
 * Timerens aktivitetsvælger (#1418), delt af topbjælken og widgetten:
 * forslaget lander på den kørende timer, overskriver aldrig et valg, gentages
 * ikke af en vælger mere, og springes over under "Fortsæt".
 */
const picker: ActivityPicker = {
  types: [
    { id: "vat", name: "Moms", color: "#222222", isDefault: true },
    { id: "payroll", name: "Løn", color: "#333333", isDefault: false },
  ],
  allowedByProject: {},
};

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock("@/providers/trpc-provider", () => ({
  trpc: {
    activityTypes: { picker: { useQuery: () => ({ data: picker }) } },
  },
}));

const { TimerActivitySelect, timerSuggestionKey } = await import(
  "../TimerActivitySelect"
);

describe("TimerActivitySelect", () => {
  let container: HTMLElement;
  let root: Root;

  function mount(count = 1) {
    act(() => {
      root.render(
        createElement(
          "div",
          null,
          ...Array.from({ length: count }, (_, i) =>
            createElement(TimerActivitySelect, {
              key: i,
              id: `activity-${i}`,
            }),
          ),
        ),
      );
    });
  }

  beforeEach(() => {
    useTimerStore.getState().resetTimer();
    useActivityPreferencesStore.setState({
      lastByProject: {},
      timerSuggestedFor: null,
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("forvælger org'ens standard på den kørende timer", () => {
    useTimerStore.getState().startTimer({ projectId: "p1" });
    mount();
    expect(useTimerStore.getState().activityTypeId).toBe("vat");
    expect(container.querySelector("select")?.value).toBe("vat");
  });

  it("et skift i vælgeren opdaterer den kørende timer", () => {
    useTimerStore.getState().startTimer({ projectId: "p1" });
    mount();
    const select = container.querySelector("select") as HTMLSelectElement;
    act(() => {
      select.value = "payroll";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(useTimerStore.getState().activityTypeId).toBe("payroll");
  });

  it("to vælgere overskriver ikke brugerens valg af ingen aktivitet", () => {
    useTimerStore.getState().startTimer({ projectId: "p1" });
    mount(1);
    act(() => useTimerStore.getState().setActivityType(null));
    mount(2);
    expect(useTimerStore.getState().activityTypeId).toBeNull();
  });

  /** Simulerer en genindlæsning: ny React-rod, stores (persisteret) består. */
  function reload() {
    act(() => root.unmount());
    root = createRoot(container);
    mount();
  }

  it('et bevidst "ingen" på en kørende timer overlever en genindlæsning', () => {
    useTimerStore.getState().startTimer({ projectId: "p1" });
    mount();
    expect(useTimerStore.getState().activityTypeId).toBe("vat");
    act(() => useTimerStore.getState().setActivityType(null));
    // Markøren ligger i den persisterede store, ikke i modulets hukommelse
    expect(useActivityPreferencesStore.getState().timerSuggestedFor).toBe(
      timerSuggestionKey(useTimerStore.getState().sessionStartTime, "p1"),
    );
    reload();
    expect(useTimerStore.getState().activityTypeId).toBeNull();
  });

  it("stop og start på samme projekt i samme tick foreslår igen", () => {
    useTimerStore.getState().startTimer({ projectId: "p1" });
    mount();
    expect(useTimerStore.getState().activityTypeId).toBe("vat");
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.now() + 60_000);
      act(() => {
        useTimerStore.getState().addMinutes(1);
        useTimerStore.getState().stopTimer();
        useTimerStore.getState().startTimer({ projectId: "p1" });
      });
    } finally {
      vi.useRealTimers();
    }
    expect(useTimerStore.getState().activityTypeId).toBe("vat");
  });

  it('"ingen" valgt før start følger med ind i sessionen', () => {
    act(() => useTimerStore.getState().updateProject("p1", "c1"));
    mount();
    expect(useTimerStore.getState().activityTypeId).toBe("vat");
    act(() => useTimerStore.getState().setActivityType(null));
    act(() => {
      useTimerStore.getState().startTimer({ projectId: "p1", clientId: "c1" });
    });
    expect(useTimerStore.getState().isRunning).toBe(true);
    expect(useTimerStore.getState().activityTypeId).toBeNull();
  });

  // Topbjælkens egne sekvenser (TimeTrackingBar.handleProjectSelect og
  // handleClientOnlySelect): updateProject og startTimer i samme tick.
  it("projektvalg i bjælken: aktiviteten fra et andet projekt følger ikke med", () => {
    act(() => useTimerStore.getState().updateProject("p1", "c1"));
    mount();
    act(() => useTimerStore.getState().setActivityType("payroll"));
    act(() => {
      useTimerStore.getState().updateProject("p2", "c1");
      useTimerStore
        .getState()
        .startTimer({ clientId: "c1", projectId: "p2", description: "" });
    });
    expect(useTimerStore.getState().isRunning).toBe(true);
    // p2's eget forslag (org'ens standard), ikke p1's "payroll"
    expect(useTimerStore.getState().activityTypeId).toBe("vat");
  });

  it("kundevalg uden projekt i bjælken: valget før start følger med", () => {
    act(() => useTimerStore.getState().updateProject("", "c1"));
    mount();
    act(() => useTimerStore.getState().setActivityType("payroll"));
    act(() => {
      useTimerStore.getState().updateProject("", "c1");
      useTimerStore.getState().startTimer({ clientId: "c1", description: "" });
    });
    expect(useTimerStore.getState().isRunning).toBe(true);
    expect(useTimerStore.getState().activityTypeId).toBe("payroll");
  });

  it("en session fra en opgave får sit eget forslag efter et 'ingen' før start", () => {
    act(() => useTimerStore.getState().updateProject("p1", "c1"));
    mount();
    act(() => useTimerStore.getState().setActivityType(null));
    act(() => {
      useTimerStore
        .getState()
        .startTimerFromTask({ id: "t1", title: "Moms", projectId: "p1" });
    });
    expect(useTimerStore.getState().isRunning).toBe(true);
    expect(useTimerStore.getState().activityTypeId).toBe("vat");
  });

  /** Vælger i den rigtige <select>, som brugeren gør */
  function pick(value: string) {
    const select = container.querySelector("select") as HTMLSelectElement;
    act(() => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  /** Gem-dialogens forvalg ud fra timerens tilstand ved stop */
  function saveDialogActivity(projectId: string) {
    const s = useTimerStore.getState();
    return initialTimerActivity({
      picker,
      projectId,
      current: s.activityTypeId,
      chosen: s.activityChosen,
      lastUsed: lastActivityFor(
        useActivityPreferencesStore.getState().lastByProject,
        projectId,
      ),
    });
  }

  it('"ingen" valgt før start står også i gem-dialogen', () => {
    useActivityPreferencesStore.setState({ lastByProject: { p1: "payroll" } });
    act(() => useTimerStore.getState().updateProject("p1", "c1"));
    mount();
    expect(useTimerStore.getState().activityTypeId).toBe("payroll");
    pick("");
    // Som topbjælkens handleStart
    act(() => {
      useTimerStore
        .getState()
        .startTimer({ clientId: "c1", projectId: "p1", description: "" });
    });
    expect(useTimerStore.getState().activityTypeId).toBeNull();
    expect(useTimerStore.getState().activityChosen).toBe(true);
    expect(saveDialogActivity("p1")).toBeNull();
  });

  it('"ingen" valgt mens timeren kører står i gem-dialogen', () => {
    useActivityPreferencesStore.setState({ lastByProject: { p1: "payroll" } });
    useTimerStore.getState().startTimer({ projectId: "p1" });
    mount();
    expect(saveDialogActivity("p1")).toBe("payroll");
    pick("");
    expect(saveDialogActivity("p1")).toBeNull();
  });

  it("et forslag er ikke et valg: gem-dialogen må forvælge", () => {
    useTimerStore.getState().startTimer({ projectId: "p1" });
    mount();
    expect(useTimerStore.getState().activityTypeId).toBe("vat");
    expect(useTimerStore.getState().activityChosen).toBe(false);
  });

  it('er skjult og foreslår intet under "Fortsæt"', () => {
    useTimerStore.getState().continueEntry({
      entryId: "entry-1",
      projectId: "p1",
      description: "Fortsat",
      hours: 1,
      activityTypeId: null,
    });
    mount();
    expect(container.querySelector("select")).toBeNull();
    expect(useTimerStore.getState().activityTypeId).toBeNull();
  });
});
