import { beforeEach, describe, expect, it } from "vitest";
import { useTimerStore } from "../timerStore";

/** Aktivitet på timeren (#1418) følger sessionen til stop og ikke længere. */
describe("timerStore — aktivitet", () => {
  beforeEach(() => {
    useTimerStore.getState().resetTimer();
  });

  it("stop returnerer aktiviteten, så gem-stien kan sende den med", () => {
    useTimerStore.getState().startTimer({
      projectId: "project-a",
      clientId: "client-a",
      activityTypeId: "activity-bookkeeping",
    });
    useTimerStore.getState().addMinutes(30);

    const stopped = useTimerStore.getState().stopTimer();

    expect(stopped?.activityTypeId).toBe("activity-bookkeeping");
    expect(useTimerStore.getState().activityTypeId).toBeNull();
  });

  it("aktiviteten kan skiftes, mens timeren kører", () => {
    useTimerStore.getState().startTimer({ projectId: "project-a" });
    useTimerStore.getState().setActivityType("activity-vat");
    useTimerStore.getState().addMinutes(5);

    expect(useTimerStore.getState().stopTimer()?.activityTypeId).toBe(
      "activity-vat",
    );
  });

  it("nulstilling rydder aktiviteten", () => {
    useTimerStore.getState().startTimer({ activityTypeId: "activity-a" });
    useTimerStore.getState().resetTimer();
    expect(useTimerStore.getState().activityTypeId).toBeNull();
  });

  it("en ny session fra en opgave eller post arver ikke forrige aktivitet", () => {
    useTimerStore.getState().setActivityType("activity-old");
    useTimerStore.getState().startTimerFromTask({
      id: "task-1",
      title: "Årsregnskab",
      projectId: "project-b",
    });
    expect(useTimerStore.getState().activityTypeId).toBeNull();

    useTimerStore.getState().resetTimer();
    useTimerStore.getState().setActivityType("activity-old");
    useTimerStore.getState().continueEntry({
      entryId: "entry-1",
      projectId: "project-b",
      description: "Fortsat",
      hours: 1,
    });
    expect(useTimerStore.getState().activityTypeId).toBeNull();
  });

  it("en start som topbjælkens beholder aktiviteten valgt før start", () => {
    useTimerStore.getState().updateProject("project-a", "client-a");
    useTimerStore.getState().setActivityType("activity-payroll");
    // Som handleStart, genvejen og den flydende knap: uden activityTypeId
    useTimerStore.getState().startTimer({
      clientId: "client-a",
      projectId: "project-a",
      description: "",
    });
    expect(useTimerStore.getState().isRunning).toBe(true);
    expect(useTimerStore.getState().activityTypeId).toBe("activity-payroll");
  });

  it("en start på et andet projekt tager ikke aktiviteten med", () => {
    useTimerStore.getState().updateProject("project-a", "client-a");
    useTimerStore.getState().setActivityType("activity-payroll");
    useTimerStore.getState().startTimer({ projectId: "project-b" });
    expect(useTimerStore.getState().activityTypeId).toBeNull();
  });

  it("et eksplicit null starter uden aktivitet", () => {
    useTimerStore.getState().updateProject("project-a", "client-a");
    useTimerStore.getState().setActivityType("activity-payroll");
    useTimerStore
      .getState()
      .startTimer({ projectId: "project-a", activityTypeId: null });
    expect(useTimerStore.getState().activityTypeId).toBeNull();
  });

  it('"Fortsæt" står på postens egen aktivitet', () => {
    useTimerStore.getState().setActivityType("activity-old");
    useTimerStore.getState().continueEntry({
      entryId: "entry-1",
      projectId: "project-b",
      description: "Fortsat",
      hours: 1,
      activityTypeId: "activity-entry",
    });
    expect(useTimerStore.getState().activityTypeId).toBe("activity-entry");
  });
});
