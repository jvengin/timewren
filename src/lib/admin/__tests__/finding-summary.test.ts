import { expect, it } from "vitest";
import { summarizeOpenFindings } from "../finding-summary";

it("counts open findings and keeps the highest severity", () => {
  expect(
    summarizeOpenFindings([
      { severity: "info", count: 4 },
      { severity: "warning", count: "2" },
    ]),
  ).toEqual({ openCount: 6, highestSeverity: "warning" });
  expect(
    summarizeOpenFindings([
      { severity: "critical", count: 1 },
      { severity: "warning", count: 5 },
    ]),
  ).toEqual({ openCount: 6, highestSeverity: "critical" });
});

it("reports no severity when nothing is open", () => {
  expect(summarizeOpenFindings([])).toEqual({
    openCount: 0,
    highestSeverity: null,
  });
  expect(summarizeOpenFindings([{ severity: "critical", count: 0 }])).toEqual({
    openCount: 0,
    highestSeverity: null,
  });
});

it("counts unknown severities without reporting them", () => {
  expect(summarizeOpenFindings([{ severity: "bogus", count: 2 }])).toEqual({
    openCount: 2,
    highestSeverity: null,
  });
});
