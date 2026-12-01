import { maxSeverity, type Severity } from "@/lib/stability/detectors";

export type OpenFindingSummary = {
  openCount: number;
  highestSeverity: Severity | null;
};

function isSeverity(value: string): value is Severity {
  return value === "critical" || value === "warning" || value === "info";
}

/**
 * Reduces open stability findings grouped by severity to the summary a
 * supporter may see: how many are open and the worst severity among them.
 */
export function summarizeOpenFindings(
  rows: ReadonlyArray<{ severity: string; count: number | string }>,
): OpenFindingSummary {
  let openCount = 0;
  let highestSeverity: Severity | null = null;
  for (const row of rows) {
    const total = Number(row.count);
    if (!(total > 0)) continue;
    openCount += total;
    if (!isSeverity(row.severity)) continue;
    highestSeverity = highestSeverity
      ? maxSeverity(highestSeverity, row.severity)
      : row.severity;
  }
  return { openCount, highestSeverity };
}
