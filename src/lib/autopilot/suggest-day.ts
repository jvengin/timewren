/**
 * suggestDay (#1355): samler en dags kalenderbegivenheder og (valgfri)
 * aktivitetsblokke fra extension/desktop til scorede tidsforslag. Intet
 * føres her; accept, afvis og autoføring sker i autopilot-routeren.
 */
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { getAIClient } from "@/lib/ai/client";
import { AIConsentRequiredError } from "@/lib/ai/provider";
import type { db as dbType } from "@/lib/db";
import {
  calendarEvents,
  calendarMatchingRules,
  clients,
  projects,
  timeEntries,
  timeSuggestionDecisions,
} from "@/lib/db/schema";
import {
  copenhagenDayEndExclusive,
  copenhagenDayStart,
  toCopenhagenDateStr,
} from "@/lib/time/copenhagen";
import { getAccessibleClientIds } from "@/lib/trpc/routers/clientAccess";
import { refineWithAI } from "./ai-refine";
import {
  type ActivityBlock,
  activityKey,
  buildDaySuggestions,
  calendarKey,
  type DaySuggestion,
  markOverlapsLogged,
  markUntimedDuplicates,
  mergeActivity,
} from "./score";

export type AutopilotAIStatus =
  | "off"
  | "used"
  | "consentRequired"
  | "notConfigured"
  | "failed";

export interface SuggestDayResult {
  date: string;
  suggestions: DaySuggestion[];
  ai: { status: AutopilotAIStatus; model: string | null; refined: number };
}

const HISTORY_DAYS = 90;

/**
 * Kun aktivitet inden for dagen (og ikke i fremtiden), klippet til dagens
 * grænser, så en blok omkring midnat ikke havner på den forkerte dag.
 */
export function clipActivityToDay(
  blocks: ActivityBlock[],
  dayStart: Date,
  until: Date,
): ActivityBlock[] {
  const from = dayStart.getTime();
  const to = until.getTime();
  return blocks.flatMap((b) => {
    const start = Math.max(b.start.getTime(), from);
    const end = Math.min(b.end.getTime(), to);
    return end > start
      ? [{ ...b, start: new Date(start), end: new Date(end) }]
      : [];
  });
}

export async function suggestDay(
  db: typeof dbType,
  params: {
    userId: string;
    orgId: string | null;
    date: string;
    activity?: ActivityBlock[];
    useAI?: boolean;
    /** Til tests; standard er nu */
    now?: Date;
  },
): Promise<SuggestDayResult> {
  const { userId, orgId, date } = params;
  const now = params.now ?? new Date();
  const dayStart = copenhagenDayStart(date);
  const dayEnd = copenhagenDayEndExclusive(date);
  // Kun det, der er sket: et møde senere i dag kan blive aflyst
  const until = new Date(Math.min(dayEnd.getTime(), now.getTime()));
  const historySince = new Date(dayStart.getTime() - HISTORY_DAYS * 86_400_000);

  const accessibleIds = orgId
    ? await getAccessibleClientIds(db, userId, orgId)
    : null;

  const [events, existing, untimed, history, rules, projectRows, clientRows] =
    await Promise.all([
      // Kalenderen er en personlig synk: kun brugerens egne begivenheder,
      // synket i den aktive organisation (samtykket er den organisations)
      db.query.calendarEvents.findMany({
        where: and(
          eq(calendarEvents.userId, userId),
          orgId
            ? eq(calendarEvents.organizationId, orgId)
            : isNull(calendarEvents.organizationId),
          eq(calendarEvents.isCancelled, false),
          eq(calendarEvents.isAllDay, false),
          eq(calendarEvents.eventType, "external"),
          gte(calendarEvents.startTime, dayStart),
          lt(calendarEvents.startTime, dayEnd),
          lte(calendarEvents.endTime, until),
          isNull(calendarEvents.linkedTimeEntryId),
        ),
        columns: {
          id: true,
          title: true,
          startTime: true,
          endTime: true,
          linkedProjectId: true,
          responseStatus: true,
        },
        orderBy: [asc(calendarEvents.startTime)],
        limit: 100,
      }),
      db.query.timeEntries.findMany({
        where: and(
          eq(timeEntries.userId, userId),
          gte(timeEntries.startTime, new Date(dayStart.getTime() - 86_400_000)),
          lt(timeEntries.startTime, dayEnd),
        ),
        columns: { startTime: true, endTime: true, hours: true },
        limit: 500,
      }),
      // Poster ført med kun dato og timer kan ikke tidsmatches
      db.query.timeEntries.findMany({
        where: and(
          eq(timeEntries.userId, userId),
          isNull(timeEntries.startTime),
          gte(timeEntries.date, dayStart),
          lt(timeEntries.date, dayEnd),
        ),
        columns: { description: true, projectId: true, clientId: true },
        // Projektets kunde, når posten kun har projekt (#1355)
        with: { project: { columns: { clientId: true } } },
        limit: 200,
      }),
      db.query.timeEntries.findMany({
        where: and(
          eq(timeEntries.userId, userId),
          gte(timeEntries.date, historySince),
          isNotNull(timeEntries.description),
          or(isNotNull(timeEntries.projectId), isNotNull(timeEntries.clientId)),
        ),
        columns: { description: true, projectId: true, clientId: true },
        orderBy: (t, { desc }) => [desc(t.date)],
        limit: 1000,
      }),
      db.query.calendarMatchingRules.findMany({
        where: eq(calendarMatchingRules.userId, userId),
        columns: { pattern: true, projectId: true, clientId: true },
      }),
      db.query.projects.findMany({
        where: and(
          orgId
            ? eq(projects.organizationId, orgId)
            : eq(projects.userId, userId),
          or(
            isNull(projects.status),
            notInArray(projects.status, ["archived", "completed"]),
          ),
        ),
        columns: { id: true, name: true, clientId: true },
        orderBy: [asc(sql`lower(${projects.name})`)],
        limit: 500,
      }),
      accessibleIds !== null && accessibleIds.length === 0
        ? Promise.resolve([])
        : db.query.clients.findMany({
            where: and(
              orgId
                ? eq(clients.organizationId, orgId)
                : eq(clients.userId, userId),
              eq(clients.isArchived, false),
              accessibleIds !== null
                ? inArray(clients.id, accessibleIds)
                : undefined,
            ),
            columns: { id: true, name: true },
            limit: 500,
          }),
    ]);

  // Beslutninger for præcis dagens kildenøgler (ikke et tidsvindue med
  // loft): en afvisning må aldrig falde ud, uanset hvor mange beslutninger
  // brugeren har truffet siden
  const activity = clipActivityToDay(params.activity ?? [], dayStart, until);
  const candidateKeys = [
    ...events.map((e) => calendarKey(e.id)),
    ...mergeActivity(activity).map(activityKey),
  ];
  const decisions =
    candidateKeys.length === 0
      ? []
      : await db.query.timeSuggestionDecisions.findMany({
          where: and(
            eq(timeSuggestionDecisions.userId, userId),
            inArray(timeSuggestionDecisions.sourceKey, candidateKeys),
          ),
          columns: { sourceKey: true },
        });

  const clientName = new Map(clientRows.map((c) => [c.id, c.name]));
  const visibleProjects = projectRows
    .filter(
      (p) =>
        accessibleIds === null ||
        p.clientId === null ||
        accessibleIds.includes(p.clientId),
    )
    .map((p) => ({
      ...p,
      clientName: p.clientId ? (clientName.get(p.clientId) ?? null) : null,
    }));
  const visibleProjectIds = new Set(visibleProjects.map((p) => p.id));
  const visibleClientIds = new Set(clientRows.map((c) => c.id));
  const existingEntries = existing.map((e) => ({
    start: e.startTime,
    end: e.endTime,
    // Uden sluttid dækker posten start + varighed (score.entrySpan)
    hours: Number(e.hours) || null,
    dayEnd: e.startTime
      ? copenhagenDayEndExclusive(toCopenhagenDateStr(e.startTime))
      : null,
  }));
  const untimedEntries = untimed.map((u) => ({
    description: u.description,
    projectId: u.projectId,
    clientId: u.clientId ?? u.project?.clientId ?? null,
  }));

  let suggestions = buildDaySuggestions({
    events: events.map((e) => ({
      id: e.id,
      title: e.title,
      start: e.startTime,
      end: e.endTime,
      linkedProjectId: e.linkedProjectId,
      responseStatus: e.responseStatus,
    })),
    activity,
    projects: visibleProjects,
    clients: clientRows,
    rules,
    // Kun historik på projekter/klienter, brugeren stadig kan se
    history: history
      .filter(
        (h) =>
          (!h.projectId || visibleProjectIds.has(h.projectId)) &&
          (!h.clientId || visibleClientIds.has(h.clientId)),
      )
      .map((h) => ({
        description: h.description ?? "",
        projectId: h.projectId,
        clientId: h.clientId,
      })),
    existing: existingEntries,
    untimed: untimedEntries,
    decided: new Set(decisions.map((d) => d.sourceKey)),
  });

  let ai: SuggestDayResult["ai"] = { status: "off", model: null, refined: 0 };
  if (params.useAI && suggestions.length > 0) {
    try {
      const client = await getAIClient({ userId, orgId });
      const refined = await refineWithAI(client, suggestions, visibleProjects);
      // AI kan have givet et forslag et nyt projekt: tjek dobbeltføring igen
      suggestions = markUntimedDuplicates(
        markOverlapsLogged(refined.suggestions, existingEntries),
        untimedEntries,
      );
      ai = { status: "used", model: client.model, refined: refined.refined };
    } catch (err) {
      ai = {
        status:
          err instanceof AIConsentRequiredError
            ? "consentRequired"
            : (err as { code?: string })?.code === "AI_NOT_CONFIGURED"
              ? "notConfigured"
              : "failed",
        model: null,
        refined: 0,
      };
      if (ai.status === "failed") {
        console.warn("[autopilot] AI refine failed:", err);
      }
    }
  }

  return { date, suggestions, ai };
}
