import { eq, isNotNull } from "drizzle-orm";
import type { Session } from "@/lib/auth";
import {
  autoApplyDay,
  eveningRuns,
  runWithBusyRetry,
} from "@/lib/autopilot/auto-apply";
import { withCronLogging } from "@/lib/cron/log-cron-run";
import { db } from "@/lib/db";
import { members, users } from "@/lib/db/schema";
import { addDaysToDateStr, copenhagenToday } from "@/lib/time/copenhagen";
import { timeRouter } from "@/lib/trpc/routers/time";
import { captureRouteError } from "@/lib/utils/sentry";

// Cron schedule: 0 21 * * * (kl. 21 dansk tid — cron-sidecaren kører Europe/Copenhagen)
// Tidsseddel-autopilot (#1355): fører sikre forslag for brugere, der har
// slået autoføring til, også når appen ikke har været åben. Kører i hver
// organisation, brugeren er medlem af (kalendere synkes pr. organisation),
// for i dag og i går (møder, der sluttede efter gårsdagens kørsel). Kun
// regler og historik, ingen AI: AI-forfining sker, når brugeren selv åbner
// gennemgangen og vælger den.

export const GET = withCronLogging("timesheet-autopilot", async () => {
  const now = new Date();
  const today = copenhagenToday(now);
  const yesterday = addDaysToDateStr(today, -1);

  const enabled = await db.query.users.findMany({
    where: isNotNull(users.timesheetAutopilotThreshold),
    columns: { id: true },
  });

  // Planen for alle brugere først, så kørsler, der svarer busy (brugeren har
  // gennemgangen åben lige nu), kan prøves igen efter de andre
  type Run = { userId: string; orgId: string; date: string };
  const runs: Run[] = [];
  let failed = 0;
  for (const { id: userId } of enabled) {
    try {
      const memberships = await db.query.members.findMany({
        where: eq(members.userId, userId),
        columns: { organizationId: true },
      });
      // Uden organisation kan time.create ikke føre noget
      for (const { orgId, date } of eveningRuns(
        memberships.map((m) => m.organizationId),
        today,
        yesterday,
      )) {
        runs.push({ userId, orgId, date });
      }
    } catch (error) {
      failed++;
      captureRouteError(error, {
        route: "/api/cron/timesheet-autopilot",
        type: "cron",
        userId,
      });
    }
  }

  const outcome = await runWithBusyRetry(
    runs,
    ({ userId, orgId, date }) =>
      // Samme vej som en manuel post: abonnement, låse, klippekort og
      // satser tjekkes af time.create, som var det brugeren selv. Posten
      // skrives i kørslens transaktion (conn).
      autoApplyDay(db, { userId, orgId, date, now }, (entry, conn) =>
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
          .create(entry),
      ),
    {
      onError: ({ userId }, error) =>
        captureRouteError(error, {
          route: "/api/cron/timesheet-autopilot",
          type: "cron",
          userId,
        }),
    },
  );

  let applied = 0;
  for (const result of outcome.results) {
    applied += result.applied;
    failed += result.failed;
  }
  // Stadig optaget efter genforsøget: intet ført, tælles som fejl
  failed += outcome.errors + outcome.stillBusy.length;

  return {
    itemsProcessed: runs.length,
    itemsSucceeded: outcome.results.length,
    itemsFailed: failed,
    metadata: {
      entriesApplied: applied,
      users: enabled.length,
      busy: outcome.stillBusy.length,
    },
  };
});
