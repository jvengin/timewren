/**
 * time.list({ endBefore }) mod rigtig Postgres: den eksklusive øvre grænse
 * lader to tilstødende uger mødes i samme øjeblik, så en post med
 * mikrosekunder lige før næste danske mandag hører til præcis én uge (#1357,
 * week_timesheet i MCP Apps).
 *
 * Kører KUN med TT_DB_TESTS=1 (se docs/testing/timer-model-tests.md).
 */

import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { weekInstantBounds } from "@/lib/api/mcp-apps/week-timesheet";
import { db } from "@/lib/db";
import { timeEntries } from "@/lib/db/schema";
import { seedAccount, webCaller } from "../ext/__tests__/fixture";

const enabled = process.env.TT_DB_TESTS === "1";

describe.skipIf(!enabled)("time.list endBefore", () => {
  it("taber ingen post mellem to tilstødende uger", async () => {
    const acc = await seedAccount();
    const owned = { userId: acc.userId, organizationId: acc.orgId };
    const [late] = await db
      .insert(timeEntries)
      .values({
        ...owned,
        description: "Sen søndag",
        hours: "1.00",
        date: new Date("2026-11-29T12:00:00Z"),
      } as never)
      .returning({ id: timeEntries.id });
    // Mikrosekunder kan ikke skrives via Date: sæt dem direkte i kolonnen.
    // 22:59:59.999500Z er søndag 23:59:59.9995 dansk tid.
    await db.execute(
      sql`UPDATE time_entries SET date = '2026-11-29 22:59:59.9995' WHERE id = ${late.id}`,
    );

    const caller = webCaller(acc);
    const list = (start: string, end: string) => {
      const b = weekInstantBounds(start, end);
      return caller.time.list({
        startDate: b.startDate,
        endBefore: b.endBefore,
        onlyOwn: true,
      });
    };
    const week48 = await list("2026-11-23", "2026-11-29");
    const week49 = await list("2026-11-30", "2026-12-06");

    expect(week48.entries.map((e) => e.id)).toEqual([late.id]);
    expect(week49.entries).toEqual([]);

    // Fixturen har reelt mikrosekunder: den tidligere inklusive grænse på
    // sidste millisekund (22:59:59.999Z) tabte posten.
    const inclusive = await caller.time.list({
      startDate: "2026-11-22T23:00:00.000Z",
      endDate: "2026-11-29T22:59:59.999Z",
      onlyOwn: true,
    });
    expect(inclusive.entries).toEqual([]);

    // Grænsen bevarer mikrosekunder (review3 P1): .9999 ligger efter posten
    // på .9995 og skal tage den med, også med dansk offset; .9994 ligger før.
    const before = (endBefore: string) =>
      caller.time.list({
        startDate: "2026-11-22T23:00:00.000Z",
        endBefore,
        onlyOwn: true,
      });
    const ids = async (endBefore: string) =>
      (await before(endBefore)).entries.map((e) => e.id);
    expect(await ids("2026-11-29T22:59:59.999900Z")).toEqual([late.id]);
    expect(await ids("2026-11-29T23:59:59.999900+01:00")).toEqual([late.id]);
    expect(await ids("2026-11-29T22:59:59.999400Z")).toEqual([]);
  });
});
