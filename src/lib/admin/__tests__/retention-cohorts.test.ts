import { describe, expect, it } from "vitest";
import {
  assembleRetentionCohorts,
  cohortMonths,
  MAX_RETENTION_MONTHS,
} from "../retention-cohorts";

describe("cohortMonths", () => {
  it("returns Danish months oldest first with exclusive ends", () => {
    const months = cohortMonths("2026-11-29", 3);
    expect(months.map((m) => m.label)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
    // 1 September 00:00 in Copenhagen (summer time) is 22:00 UTC the day before
    expect(months[0].start.toISOString()).toBe("2026-08-31T22:00:00.000Z");
    // 1 November 00:00 (winter time) is 23:00 UTC
    expect(months[1].end.toISOString()).toBe("2026-10-31T23:00:00.000Z");
    expect(months[1].end).toEqual(months[2].start);
  });
});

describe("assembleRetentionCohorts", () => {
  const months = cohortMonths("2026-11-29", 8);

  it("fills follow-up months up to now, at most five, with zeros for gaps", () => {
    const rows = [
      { cohort_idx: 0, active_idx: null, n: "4" },
      { cohort_idx: 0, active_idx: 2, n: "3" },
      { cohort_idx: 0, active_idx: 5, n: 1 },
      { cohort_idx: 5, active_idx: null, n: 2 },
      { cohort_idx: 5, active_idx: 7, n: 1 },
    ];
    const result = assembleRetentionCohorts(months, rows);
    expect(result).toHaveLength(8);
    expect(result[0]).toEqual({
      cohortMonth: "2026-04",
      signupCount: 4,
      retention: [0, 3, 0, 0, 1],
    });
    expect(result[0].retention).toHaveLength(MAX_RETENTION_MONTHS);
    // Two months of follow-up exist for a cohort two months back
    expect(result[5]).toEqual({
      cohortMonth: "2026-09",
      signupCount: 2,
      retention: [0, 1],
    });
  });

  it("gives empty cohorts and the current month no retention", () => {
    const result = assembleRetentionCohorts(months, [
      { cohort_idx: 7, active_idx: null, n: 9 },
    ]);
    expect(result[3]).toEqual({
      cohortMonth: "2026-07",
      signupCount: 0,
      retention: [],
    });
    expect(result[7]).toEqual({
      cohortMonth: "2026-11",
      signupCount: 9,
      retention: [],
    });
  });
});
