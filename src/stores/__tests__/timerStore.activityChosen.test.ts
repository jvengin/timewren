// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { activityResetForRemoteProject, useTimerStore } from "../timerStore";

/**
 * `activityChosen` (#1418): om brugeren selv valgte timerens aktivitet. Et
 * valg følger sessionen og nulstilles, når projektet skifter, eller sessionen
 * slutter.
 */
describe("timerStore — activityChosen", () => {
  beforeEach(() => {
    useTimerStore.getState().resetTimer();
  });

  it("et projektskift på en kørende timer nulstiller valget, aktiviteten står", () => {
    useTimerStore.getState().startTimer({ projectId: "p1" });
    useTimerStore.getState().setActivityType("payroll");
    expect(useTimerStore.getState().activityChosen).toBe(true);

    useTimerStore.getState().updateProject("p2", "c1");

    expect(useTimerStore.getState().activityChosen).toBe(false);
    expect(useTimerStore.getState().activityTypeId).toBe("payroll");
  });

  it("stop og nulstil fjerner valget", () => {
    useTimerStore.getState().startTimer({ projectId: "p1" });
    useTimerStore.getState().setActivityType(null);
    useTimerStore.getState().addMinutes(5);
    useTimerStore.getState().stopTimer();
    expect(useTimerStore.getState().activityChosen).toBe(false);

    useTimerStore.getState().startTimer({ projectId: "p1" });
    useTimerStore.getState().setActivityType(null);
    useTimerStore.getState().resetTimer();
    expect(useTimerStore.getState().activityChosen).toBe(false);
  });

  it("et forslag er ikke et valg", () => {
    useTimerStore.getState().setActivityType("vat", { chosen: false });
    expect(useTimerStore.getState().activityChosen).toBe(false);
  });

  it("et projekt fra serveren fjerner aktiviteten og valget", () => {
    useTimerStore.getState().startTimer({ projectId: "p1" });
    useTimerStore.getState().setActivityType("payroll");
    // Som useTimerSync, når en anden enhed skifter projekt
    useTimerStore.setState({
      ...activityResetForRemoteProject("p2"),
      projectId: "p2",
    });
    expect(useTimerStore.getState().activityTypeId).toBeNull();
    expect(useTimerStore.getState().activityChosen).toBe(false);
  });

  it("samme projekt fra serveren rører ikke aktiviteten", () => {
    useTimerStore.getState().startTimer({ projectId: "p1" });
    useTimerStore.getState().setActivityType("payroll");
    expect(activityResetForRemoteProject("p1")).toEqual({});
  });

  it("gammel gemt tilstand uden nøglen giver false", async () => {
    localStorage.setItem(
      "timer-storage",
      JSON.stringify({
        state: {
          isRunning: false,
          projectId: "p1",
          activityTypeId: "payroll",
          sessionStartTime: null,
          elapsedTime: 0,
        },
        version: 0,
      }),
    );
    // Som en sideindlæsning: en frisk store hydreres fra den gemte tilstand
    vi.resetModules();
    const { useTimerStore: fresh } = await import("../timerStore");
    await fresh.persist.rehydrate();
    expect(fresh.getState().activityTypeId).toBe("payroll");
    expect(fresh.getState().activityChosen).toBe(false);
  });
});
