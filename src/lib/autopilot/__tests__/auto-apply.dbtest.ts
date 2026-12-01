/**
 * Autoføring (#1355) mod rigtig Postgres med den rigtige time.create: en
 * sikker kalenderbegivenhed bliver ført, beslutningen gemt og begivenheden
 * koblet, og en samtidig kørsel for samme bruger svarer busy uden at føre.
 *
 * Unit-testene i ../auto-apply.test.ts bruger en falsk db; denne fil viser,
 * at time.create's egen transaktion virker inde i kørslens transaktion
 * (en reserveret postgres.js-forbindelse har ingen `begin`, og det slap
 * igennem en falsk db før).
 *
 * Kører KUN med TT_DB_TESTS=1 (se docs/testing/timer-model-tests.md).
 */

import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  calendarEvents,
  clients,
  projects,
  timeEntries,
  timeSuggestionDecisions,
  users,
} from "@/lib/db/schema";
import { timeRouter } from "@/lib/trpc/routers/time";
import {
  seedAccount,
  webCaller,
} from "../../trpc/routers/ext/__tests__/fixture";
import { autoApplyDay } from "../auto-apply";

const enabled = process.env.TT_DB_TESTS === "1";

const DATE = "2026-11-26";
// 09:00-10:00 dansk tid (UTC+1 i november); kolonnerne er zoneløse UTC
const START = new Date("2026-11-26T08:00:00Z");
const END = new Date("2026-11-26T09:00:00Z");
const NOW = new Date("2026-11-26T20:00:00Z");

async function seedDay() {
  const acc = await seedAccount();
  const owned = { userId: acc.userId, organizationId: acc.orgId };
  const [client] = await db
    .insert(clients)
    .values({ ...owned, name: "Autopilot ApS", defaultHourlyRate: "500" })
    .returning({ id: clients.id });
  const [project] = await db
    .insert(projects)
    .values({ ...owned, name: "Autopilot-projekt", clientId: client.id })
    .returning({ id: projects.id });
  const [event] = await db
    .insert(calendarEvents)
    .values({
      ...owned,
      title: "Statusmøde",
      startTime: START,
      endTime: END,
      eventType: "external",
      linkedProjectId: project.id,
    })
    .returning({ id: calendarEvents.id });
  await db
    .update(users)
    .set({ timesheetAutopilotThreshold: 80 })
    .where(eq(users.id, acc.userId));
  return { acc, projectId: project.id, eventId: event.id };
}

function cronCreate(userId: string, orgId: string) {
  return (
    entry: Parameters<Parameters<typeof autoApplyDay>[2]>[0],
    conn: typeof db,
  ) =>
    timeRouter
      .createCaller({
        session: {
          user: { id: userId },
          activeOrganizationId: orgId,
        } as Session & { activeOrganizationId: string },
        db: conn,
        headers: null,
        orgOverride: orgId,
      })
      .create(entry);
}

describe.skipIf(!enabled)("autoApplyDay mod Postgres", () => {
  it("fører en sikker kalenderbegivenhed via den rigtige time.create", async () => {
    const { acc, projectId, eventId } = await seedDay();

    const result = await autoApplyDay(
      db,
      { userId: acc.userId, orgId: acc.orgId, date: DATE, now: NOW },
      cronCreate(acc.userId, acc.orgId),
    );
    expect(result).toMatchObject({ threshold: 80, applied: 1, failed: 0 });

    const entries = await db.query.timeEntries.findMany({
      where: eq(timeEntries.userId, acc.userId),
      columns: {
        id: true,
        projectId: true,
        hours: true,
        startTime: true,
        source: true,
      },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      projectId,
      startTime: START,
      source: "autopilot",
    });
    expect(Number(entries[0].hours)).toBe(1);

    const decision = await db.query.timeSuggestionDecisions.findFirst({
      where: and(
        eq(timeSuggestionDecisions.userId, acc.userId),
        eq(timeSuggestionDecisions.sourceKey, `calendar:${eventId}`),
      ),
    });
    expect(decision).toMatchObject({
      decision: "auto_applied",
      timeEntryId: entries[0].id,
    });
    const event = await db.query.calendarEvents.findFirst({
      where: eq(calendarEvents.id, eventId),
      columns: { linkedTimeEntryId: true },
    });
    expect(event?.linkedTimeEntryId).toBe(entries[0].id);

    // En ny kørsel fører ikke det samme igen
    const again = await autoApplyDay(
      db,
      { userId: acc.userId, orgId: acc.orgId, date: DATE, now: NOW },
      cronCreate(acc.userId, acc.orgId),
    );
    expect(again).toMatchObject({ applied: 0, failed: 0 });
  });

  it("skuffens autopilot.autoApply fører også via time.create", async () => {
    const { acc } = await seedDay();
    // Skuffen fører kun i dag og i går: "nu" er testdagens aften
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    try {
      const result = await webCaller(acc).autopilot.autoApply({ date: DATE });
      expect(result).toMatchObject({ applied: 1, failed: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("skuffen fører intet uden klik på en dag før i går", async () => {
    const { acc } = await seedDay();
    // Tre dage efter testdagen
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW.getTime() + 3 * 86_400_000));
    try {
      const result = await webCaller(acc).autopilot.autoApply({ date: DATE });
      expect(result).toMatchObject({ applied: 0, outOfRange: true });
    } finally {
      vi.useRealTimers();
    }
    const entries = await db.query.timeEntries.findMany({
      where: eq(timeEntries.userId, acc.userId),
      columns: { id: true },
    });
    expect(entries).toEqual([]);
  });

  it("en samtidig kørsel for samme bruger svarer busy og fører intet", async () => {
    const { acc } = await seedDay();
    const key = `timesheet-autopilot:${acc.userId}`;
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => {
      locked = r;
    });
    // En anden kørsel holder brugerens lås i sin transaktion
    const holder = db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
      locked();
      await held;
    });
    await isLocked;
    try {
      const result = await autoApplyDay(
        db,
        { userId: acc.userId, orgId: acc.orgId, date: DATE, now: NOW },
        cronCreate(acc.userId, acc.orgId),
      );
      expect(result).toMatchObject({ applied: 0, busy: true });
    } finally {
      release();
      await holder;
    }
    const entries = await db.query.timeEntries.findMany({
      where: eq(timeEntries.userId, acc.userId),
      columns: { id: true },
    });
    expect(entries).toHaveLength(0);

    // Låsen er sluppet med transaktionen: nu føres posten
    const after = await autoApplyDay(
      db,
      { userId: acc.userId, orgId: acc.orgId, date: DATE, now: NOW },
      cronCreate(acc.userId, acc.orgId),
    );
    expect(after).toMatchObject({ applied: 1 });
  });
});
