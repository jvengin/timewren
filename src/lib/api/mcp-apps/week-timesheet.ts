// SPDX-FileCopyrightText: 2025-present Mahope
// SPDX-License-Identifier: AGPL-3.0-only
import {
  addDaysToDateStr,
  copenhagenDayEndExclusive,
  copenhagenDayStart,
  copenhagenToday,
  isDateStr,
  toCopenhagenDateStr,
  weekStartDateStr,
} from "@/lib/time/copenhagen";

/** En tidsregistrering, som time.list returnerer den (kun de felter vi læser). */
export interface WeekEntryInput {
  id: string;
  description?: string | null;
  hours: string | number | null;
  date: string | Date;
  startTime?: string | Date | null;
  endTime?: string | Date | null;
  isBillable?: boolean | null;
  isBilled?: boolean | null;
  clientId?: string | null;
  projectId?: string | null;
  client?: { name?: string | null } | null;
  project?: {
    name?: string | null;
    client?: { name?: string | null } | null;
  } | null;
}

export interface WeekEntry {
  id: string;
  description: string;
  hours: number;
  clientId: string | null;
  clientName: string | null;
  projectId: string | null;
  projectName: string | null;
  isBillable: boolean;
  isBilled: boolean;
  startTime: string | null;
  endTime: string | null;
}

export interface WeekDay {
  date: string;
  /** ISO-ugedag: 1 = mandag … 7 = søndag. */
  weekday: number;
  hours: number;
  entries: WeekEntry[];
}

export interface WeekTimesheet {
  weekStart: string;
  weekEnd: string;
  isoWeek: number;
  isoYear: number;
  previousWeek: string;
  nextWeek: string;
  days: WeekDay[];
  totalHours: number;
  billableHours: number;
  entryCount: number;
  /** Ugen havde flere poster end der blev hentet. */
  truncated: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** ISO-uge og -år for en dato ("yyyy-MM-dd"). */
export function isoWeekOf(dateStr: string): { week: number; year: number } {
  // Torsdagen i samme uge afgør året (ISO 8601).
  const thursday = addDaysToDateStr(weekStartDateStr(dateStr), 3);
  const [y, m, d] = thursday.split("-").map(Number);
  const t = Date.UTC(y, m - 1, d);
  const jan1 = Date.UTC(y, 0, 1);
  return { week: Math.floor((t - jan1) / 86_400_000 / 7) + 1, year: y };
}

/** Mandag og søndag for ugen, der indeholder `date` (standard: i dag, dansk tid). */
export function weekRange(date?: string, now: Date = new Date()) {
  const anchor = date && isDateStr(date) ? date : copenhagenToday(now);
  const weekStart = weekStartDateStr(anchor);
  return { weekStart, weekEnd: addDaysToDateStr(weekStart, 6) };
}

/**
 * Ugens grænser som øjeblikke til time.list: fra dansk midnat mandag
 * (inklusiv) til næste mandags danske midnat (eksklusiv). Datoerne alene ville
 * blive tolket som UTC-døgn og miste poster mellem dansk midnat og UTC-midnat,
 * og en inklusiv slutgrænse på sidste millisekund ville tabe poster med
 * mikrosekunder (kolonnen er en PostgreSQL-timestamp) fra begge uger.
 */
export function weekInstantBounds(weekStart: string, weekEnd: string) {
  return {
    startDate: copenhagenDayStart(weekStart).toISOString(),
    endBefore: copenhagenDayEndExclusive(weekEnd).toISOString(),
  };
}

function dayKey(value: string | Date): string {
  if (typeof value === "string" && isDateStr(value)) return value;
  return toCopenhagenDateStr(new Date(value));
}

function iso(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Ugens poster grupperet pr. dag, mandag til søndag, med totaler. */
export function buildWeekTimesheet(
  entries: WeekEntryInput[],
  weekStart: string,
  truncated = false,
): WeekTimesheet {
  const weekEnd = addDaysToDateStr(weekStart, 6);
  const days: WeekDay[] = Array.from({ length: 7 }, (_, i) => ({
    date: addDaysToDateStr(weekStart, i),
    weekday: i + 1,
    hours: 0,
    entries: [],
  }));
  let total = 0;
  let billable = 0;
  let count = 0;
  for (const e of entries) {
    const day = days.find((d) => d.date === dayKey(e.date));
    if (!day) continue;
    const hours = Number(e.hours ?? 0) || 0;
    day.entries.push({
      id: e.id,
      description: e.description ?? "",
      hours: round2(hours),
      clientId: e.clientId ?? null,
      clientName: e.client?.name ?? e.project?.client?.name ?? null,
      projectId: e.projectId ?? null,
      projectName: e.project?.name ?? null,
      isBillable: Boolean(e.isBillable),
      isBilled: Boolean(e.isBilled),
      startTime: iso(e.startTime),
      endTime: iso(e.endTime),
    });
    day.hours += hours;
    total += hours;
    if (e.isBillable) billable += hours;
    count++;
  }
  for (const d of days) {
    d.hours = round2(d.hours);
    d.entries.sort((a, b) =>
      (a.startTime ?? "").localeCompare(b.startTime ?? ""),
    );
  }
  const { week, year } = isoWeekOf(weekStart);
  return {
    weekStart,
    weekEnd,
    isoWeek: week,
    isoYear: year,
    previousWeek: addDaysToDateStr(weekStart, -7),
    nextWeek: addDaysToDateStr(weekStart, 7),
    days,
    totalHours: round2(total),
    billableHours: round2(billable),
    entryCount: count,
    truncated,
  };
}

/**
 * Tekstresultatet, som værter uden MCP Apps viser (og modellen læser):
 * én linje pr. dag med timer, så svaret giver mening uden visningen.
 */
export function weekTimesheetSummary(sheet: WeekTimesheet): string {
  const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const lines = [
    `Week ${sheet.isoWeek} ${sheet.isoYear} (${sheet.weekStart} to ${sheet.weekEnd}): ${sheet.totalHours.toFixed(2)} h in ${sheet.entryCount} entries, ${sheet.billableHours.toFixed(2)} h billable.`,
    ...sheet.days.map(
      (d) =>
        `${names[d.weekday - 1]} ${d.date}: ${d.hours.toFixed(2)} h (${d.entries.length})`,
    ),
  ];
  if (sheet.truncated)
    lines.push(
      "Only the first 1000 entries are included; use list_time_entries with startDate/endDate for the rest.",
    );
  lines.push(
    "Edit an entry with update_time_entry (billed entries are locked). Pass week (any date in the week) to see another week.",
  );
  return lines.join("\n");
}
