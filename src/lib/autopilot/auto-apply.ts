/**
 * Autoføring af sikre tidsforslag (#1355), kørt på serveren: fra skuffen
 * (autopilot.autoApply) og fra aftenkørslen (cron timesheet-autopilot).
 *
 * Listen bygges på ny lige før føringen, så den altid afspejler det, der
 * allerede er ført, og udvælgelsen (autoApplicable) er den samme som
 * testene dækker: tærskel, projekt/kunde, ingen mulig dobbeltføring og
 * ingen overlap mellem de førte. Selve posten oprettes via time.create
 * (injiceret), så klippekort, satser og låse følger samme vej som en
 * manuel post.
 */
import { and, eq, sql } from "drizzle-orm";
import type { db as dbType } from "@/lib/db";
import {
  calendarEvents,
  timeSuggestionDecisions,
  users,
} from "@/lib/db/schema";
import { addDaysToDateStr, copenhagenToday } from "@/lib/time/copenhagen";
import { clientEntryIdFor } from "./entry-id";
import { autoApplicable, type DaySuggestion } from "./score";
import { suggestDay } from "./suggest-day";

/**
 * Autoføring uden klik sker kun for i dag og i går (dansk dato), som
 * aftenkørslen. Ældre dage kan stadig gennemgås og accepteres enkeltvis, men
 * at bladre tilbage i skuffen må aldrig føre tid på en gammel (måske
 * faktureret) dag.
 */
export function isAutoApplyDate(date: string, now: Date = new Date()): boolean {
  const today = copenhagenToday(now);
  return date === today || date === addDaysToDateStr(today, -1);
}

export type SuggestionDecision = "accepted" | "dismissed" | "auto_applied";

/** Gemmer en beslutning, så forslaget ikke kommer igen */
export async function recordSuggestionDecision(
  db: typeof dbType,
  input: {
    userId: string;
    orgId: string | null;
    sourceKey: string;
    decision: SuggestionDecision;
    timeEntryId?: string | null;
    confidence?: number | null;
  },
): Promise<void> {
  await db
    .insert(timeSuggestionDecisions)
    .values({
      userId: input.userId,
      organizationId: input.orgId,
      sourceKey: input.sourceKey,
      decision: input.decision,
      timeEntryId: input.timeEntryId ?? null,
      confidence: input.confidence ?? null,
    })
    .onConflictDoUpdate({
      target: [
        timeSuggestionDecisions.userId,
        timeSuggestionDecisions.sourceKey,
      ],
      set: {
        decision: input.decision,
        timeEntryId: input.timeEntryId ?? null,
        confidence: input.confidence ?? null,
        createdAt: new Date(),
      },
    });

  // Kalenderbegivenheden kobles til posten, som ved auto-track
  const calendarId = input.sourceKey.startsWith("calendar:")
    ? input.sourceKey.slice("calendar:".length)
    : null;
  if (calendarId && input.timeEntryId) {
    await db
      .update(calendarEvents)
      .set({ linkedTimeEntryId: input.timeEntryId, updatedAt: new Date() })
      .where(
        and(
          eq(calendarEvents.id, calendarId),
          eq(calendarEvents.userId, input.userId),
        ),
      );
  }
}

/** Det, autoføringen beder time.create om */
export interface AutoApplyEntryInput {
  description: string;
  hours: number;
  date: string;
  startTime: string;
  endTime: string;
  projectId?: string;
  clientId?: string;
  clientEntryId: string;
  /** Autoførte poster kan skelnes fra manuelle i rapporter og audit */
  source: "autopilot";
}

/**
 * Opretter én post. `db` er kørslens transaktion (en savepoint pr. post):
 * posten skal skrives på den, ikke på den fælles pool (se autoApplyDay).
 * time.create åbner selv en transaktion på `db`, som så bliver en savepoint
 * på samme forbindelse.
 */
export type CreateEntry = (
  input: AutoApplyEntryInput,
  db: typeof dbType,
) => Promise<{ id: string; complianceWarnings?: string[] | null }>;

export interface AutoApplyResult {
  threshold: number | null;
  applied: number;
  failed: number;
  warnings: string[];
  /** En anden kørsel for brugeren var i gang; intet er ført */
  busy?: boolean;
  /** Datoen er ældre end i går: intet føres uden klik */
  outOfRange?: boolean;
}

export function entryInputFor(
  s: DaySuggestion,
  date: string,
  clientEntryId: string,
): AutoApplyEntryInput {
  return {
    description: s.description,
    hours: s.hours,
    date,
    startTime: s.start.toISOString(),
    endTime: s.end.toISOString(),
    projectId: s.projectId ?? undefined,
    clientId: s.clientId ?? undefined,
    clientEntryId,
    source: "autopilot",
  };
}

export async function autoApplyDay(
  db: typeof dbType,
  params: {
    userId: string;
    orgId: string | null;
    date: string;
    useAI?: boolean;
    now?: Date;
  },
  createEntry: CreateEntry,
): Promise<AutoApplyResult> {
  if (!isAutoApplyDate(params.date, params.now)) {
    return {
      threshold: null,
      applied: 0,
      failed: 0,
      warnings: [],
      outOfRange: true,
    };
  }
  const user = await db.query.users.findFirst({
    where: eq(users.id, params.userId),
    columns: { timesheetAutopilotThreshold: true },
  });
  const threshold = user?.timesheetAutopilotThreshold ?? null;
  const result: AutoApplyResult = {
    threshold,
    applied: 0,
    failed: 0,
    warnings: [],
  };
  if (threshold == null) return result;

  // Én kørsel ad gangen pr. bruger (skuffe, anden fane, aftenkørsel): ellers
  // kan to kørsler læse samme tilstand og føre hver sit overlappende forslag.
  // Hele kørslen (forslag, poster, beslutninger) sker i én transaktion med en
  // transaktionslås. Den holder én forbindelse fra poolen og låner ikke en
  // mere, mens låsen holdes: time.create's egen transaktion bliver en
  // savepoint på samme forbindelse. Låsen slippes ved commit eller rollback,
  // også hvis processen dør. AI-opslag (ai/client) bruger stadig den fælles
  // pool kortvarigt; derfor er antallet af samtidige kørsler loftet.
  // (En reserveret postgres.js-forbindelse duer ikke: den har ingen `begin`,
  // så time.create's transaktion kaster dér.)
  await withRunSlot(() =>
    db.transaction(async (tx) => {
      const key = `timesheet-autopilot:${params.userId}`;
      const [row] = await tx.execute<{ locked: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtext(${key})) as locked`,
      );
      if (!row?.locked) {
        result.busy = true;
        return;
      }
      await applySure(asDb(tx), params, threshold, createEntry, result);
    }),
  );
  return result;
}

type Tx = Parameters<Parameters<typeof dbType.transaction>[0]>[0];

/**
 * En transaktion som `db`: time.create og suggestDay tager `typeof db`, og
 * en drizzle-transaktion har samme forespørgsels-API (samt `transaction`,
 * der bliver en savepoint).
 */
function asDb(tx: Tx): typeof dbType {
  return tx as unknown as typeof dbType;
}

/** Højst så mange autoføringer holder en forbindelse ad gangen pr. proces */
export const MAX_CONCURRENT_RUNS = 4;
let activeRuns = 0;
const waiting: (() => void)[] = [];

async function withRunSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeRuns >= MAX_CONCURRENT_RUNS) {
    // Pladsen overdrages af den, der slutter (activeRuns tælles ikke ned)
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    activeRuns++;
  }
  try {
    return await fn();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else activeRuns--;
  }
}

async function applySure(
  db: typeof dbType,
  params: Parameters<typeof autoApplyDay>[1],
  threshold: number,
  createEntry: CreateEntry,
  result: AutoApplyResult,
): Promise<void> {
  const day = await suggestDay(db, {
    userId: params.userId,
    orgId: params.orgId,
    date: params.date,
    useAI: params.useAI,
    now: params.now,
  });

  for (const s of autoApplicable(day.suggestions, threshold)) {
    try {
      // Savepoint pr. forslag: fejler en post (låst dag, SQL-fejl), rulles
      // kun den tilbage, og kørslens transaktion fortsætter
      const entry = await db.transaction(async (sp) => {
        const created = await createEntry(
          entryInputFor(
            s,
            params.date,
            await clientEntryIdFor(params.userId, s.key),
          ),
          asDb(sp),
        );
        await recordSuggestionDecision(asDb(sp), {
          userId: params.userId,
          orgId: params.orgId,
          sourceKey: s.key,
          decision: "auto_applied",
          timeEntryId: created.id,
          confidence: s.confidence,
        });
        return created;
      });
      result.applied++;
      result.warnings.push(...(entry.complianceWarnings ?? []));
    } catch {
      // Låst dag, manglende abonnement o.l.: forslaget bliver stående
      result.failed++;
    }
  }
}

/**
 * Aftenkørslens plan for én bruger: hver organisation, brugeren er medlem
 * af (kalendere er synket pr. organisation), for i går og i dag. I går er
 * med, fordi et møde, der sluttede efter gårsdagens kørsel kl. 21, ellers
 * aldrig ville blive ført. Allerede ført tid og overlap stopper dubletter.
 */
export function eveningRuns(
  orgIds: string[],
  today: string,
  yesterday: string,
): { orgId: string; date: string }[] {
  const unique = [...new Set(orgIds)];
  return [yesterday, today].flatMap((date) =>
    unique.map((orgId) => ({ orgId, date })),
  );
}

/**
 * Kører alle aftenkørslens planer og prøver dem, der svarede `busy` (en
 * anden kørsel for brugeren holdt låsen, intet er ført), igen efter de
 * andre: højst `rounds` gange i alt. Før hver ny runde ventes
 * `retryDelayMs`, så den kørsel, der holdt låsen (typisk skuffen), kan nå at
 * blive færdig; med få brugere ville genforsøget ellers ske straks. En plan,
 * der kaster, prøves ikke igen.
 */
export const EVENING_BUSY_RETRY_DELAY_MS = 30_000;

export async function runWithBusyRetry<R>(
  runs: R[],
  apply: (run: R) => Promise<AutoApplyResult>,
  options: {
    rounds?: number;
    retryDelayMs?: number;
    sleep?: (ms: number) => Promise<void>;
    onError?: (run: R, error: unknown) => void;
  } = {},
): Promise<{ results: AutoApplyResult[]; stillBusy: R[]; errors: number }> {
  const rounds = options.rounds ?? 2;
  const retryDelayMs = options.retryDelayMs ?? EVENING_BUSY_RETRY_DELAY_MS;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const results: AutoApplyResult[] = [];
  let errors = 0;
  let pending = runs;
  for (let round = 0; round < rounds && pending.length > 0; round++) {
    if (round > 0) await sleep(retryDelayMs);
    const busy: R[] = [];
    for (const run of pending) {
      try {
        const result = await apply(run);
        if (result.busy) busy.push(run);
        else results.push(result);
      } catch (error) {
        errors++;
        options.onError?.(run, error);
      }
    }
    pending = busy;
  }
  return { results, stillBusy: pending, errors };
}
