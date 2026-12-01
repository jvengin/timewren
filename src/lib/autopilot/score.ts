/**
 * Tidsseddel-autopilot (#1355): rene regler, der gør en dags kalender- og
 * aktivitetsdata til tidsforslag med sikkerhed (0-100) og en begrundelse.
 * Ingen DB, ingen AI: deterministisk og testbar. AI kan bagefter forfine
 * forslag med lav sikkerhed (se ./ai-refine), men kun med org-samtykke.
 */

export type SuggestionSource = "calendar" | "browser" | "desktop";

export type SuggestionReasonCode =
  | "linkedProject"
  | "matchingRule"
  | "history"
  | "similarHistory"
  | "nameInTitle"
  | "ai"
  | "loggedWithoutTime"
  | "overlapsLogged"
  | "noMatch";

export interface SuggestionReason {
  code: SuggestionReasonCode;
  /** Til i18n: fx { pattern: "standup" } eller { count: 4 } */
  params?: Record<string, string | number>;
}

export interface AutopilotEvent {
  id: string;
  title: string;
  start: Date;
  end: Date;
  linkedProjectId?: string | null;
  responseStatus?: string | null;
}

/** Aktivitet fra extension/desktop (sendt af klienten, gemmes ikke) */
export interface ActivityBlock {
  source: "browser" | "desktop";
  /** Domæne eller app-navn, fx "github.com" eller "Figma" */
  label: string;
  title?: string;
  start: Date;
  end: Date;
}

export interface AutopilotProject {
  id: string;
  name: string;
  clientId: string | null;
  clientName?: string | null;
}

export interface AutopilotClient {
  id: string;
  name: string;
}

export interface AutopilotRule {
  pattern: string;
  projectId: string | null;
  clientId: string | null;
}

/** Tidligere poster: beskrivelse → projekt/klient (læring fra historik) */
export interface HistoryEntry {
  description: string;
  projectId: string | null;
  clientId: string | null;
}

export interface ExistingEntry {
  start: Date | null;
  end: Date | null;
  /** Varighed i timer; bruges, når sluttid mangler */
  hours?: number | null;
  /** Slutningen af postens dag; bruges, når både sluttid og varighed mangler */
  dayEnd?: Date | null;
}

/** En post på dagen uden klokkeslæt (kun dato og timer) */
export interface UntimedEntry {
  description: string | null;
  projectId: string | null;
  /** Postens kunde, eller projektets kunde, hvis posten kun har projekt */
  clientId: string | null;
}

export interface DaySuggestion {
  /** Stabil nøgle pr. kilde, fx "calendar:<id>" */
  key: string;
  source: SuggestionSource;
  start: Date;
  end: Date;
  hours: number;
  description: string;
  projectId: string | null;
  clientId: string | null;
  /** 0-100 */
  confidence: number;
  reason: SuggestionReason;
  /** Kan allerede være ført uden klokkeslæt: vises, men føres aldrig selv */
  needsReview?: boolean;
}

export interface ScoreInput {
  events: AutopilotEvent[];
  activity?: ActivityBlock[];
  projects: AutopilotProject[];
  clients: AutopilotClient[];
  rules: AutopilotRule[];
  history: HistoryEntry[];
  existing: ExistingEntry[];
  /** Dagens poster uden klokkeslæt (kan ikke tidsmatches) */
  untimed?: UntimedEntry[];
  /** Nøgler brugeren allerede har accepteret eller afvist */
  decided: Set<string>;
}

const MIN_MINUTES = 10;
/** Under laveste tærskel (50): et muligt dobbeltforslag føres aldrig selv */
const UNTIMED_CAP = 45;
const ACTIVITY_GAP_MS = 5 * 60_000;

export function normalizeTitle(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function tokens(s: string): Set<string> {
  return new Set(
    normalizeTitle(s)
      .split(" ")
      .filter((t) => t.length > 2),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

function overlapMs(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) {
  return Math.max(
    0,
    Math.min(aEnd.getTime(), bEnd.getTime()) -
      Math.max(aStart.getTime(), bStart.getTime()),
  );
}

/** Stabil nøgle for en kalenderbegivenhed */
export function calendarKey(eventId: string): string {
  return `calendar:${eventId}`;
}

/** Stabil nøgle for en (sammenlagt) aktivitetsblok */
export function activityKey(
  block: Pick<ActivityBlock, "source" | "label" | "start">,
): string {
  return `${block.source}:${block.label}:${block.start.toISOString()}`;
}

/**
 * Tidsrummet, en ført post dækker. En post med starttid, men uden sluttid
 * (API, MCP, import) dækker start + varighed, og uden varighed resten af
 * sin dag. Uden starttid kan posten ikke tidsmatches (se untimed).
 */
export function entrySpan(e: ExistingEntry): { start: Date; end: Date } | null {
  if (!e.start) return null;
  if (e.end) return { start: e.start, end: e.end };
  if (e.hours != null && e.hours > 0) {
    return {
      start: e.start,
      end: new Date(e.start.getTime() + e.hours * 3_600_000),
    };
  }
  return e.dayEnd && e.dayEnd > e.start
    ? { start: e.start, end: e.dayEnd }
    : null;
}

/** Er mere end halvdelen af tidsrummet allerede ført? */
export function isAlreadyLogged(
  start: Date,
  end: Date,
  existing: ExistingEntry[],
): boolean {
  const span = end.getTime() - start.getTime();
  if (span <= 0) return true;
  let covered = 0;
  for (const e of existing) {
    const s = entrySpan(e);
    if (!s) continue;
    covered += overlapMs(start, end, s.start, s.end);
  }
  return covered / span > 0.5;
}

interface Match {
  projectId: string | null;
  clientId: string | null;
  confidence: number;
  reason: SuggestionReason;
}

/** Projekt/klient for en titel ud fra regler, historik og navne */
export function matchTitle(
  title: string,
  ctx: Pick<ScoreInput, "projects" | "clients" | "rules" | "history">,
): Match {
  const norm = normalizeTitle(title);
  const projectById = new Map(ctx.projects.map((p) => [p.id, p]));

  // 1. Brugerens egne kalenderregler (#523)
  for (const rule of ctx.rules) {
    const pattern = normalizeTitle(rule.pattern);
    if (pattern && norm.includes(pattern)) {
      const project = rule.projectId ? projectById.get(rule.projectId) : null;
      return {
        projectId: project?.id ?? null,
        clientId: rule.clientId ?? project?.clientId ?? null,
        confidence: 85,
        reason: { code: "matchingRule", params: { pattern: rule.pattern } },
      };
    }
  }

  // 2. Samme titel er ført før: hvor ofte på samme projekt?
  const same = ctx.history.filter(
    (h) =>
      normalizeTitle(h.description) === norm && (h.projectId || h.clientId),
  );
  if (norm && same.length > 0) {
    const counts = new Map<string, { n: number; h: HistoryEntry }>();
    for (const h of same) {
      const k = `${h.projectId ?? ""}|${h.clientId ?? ""}`;
      const c = counts.get(k);
      if (c) c.n++;
      else counts.set(k, { n: 1, h });
    }
    const best = [...counts.values()].sort((a, b) => b.n - a.n)[0];
    const share = best.n / same.length;
    // 1 gang: 65; flere gange og entydigt: op til 90
    const confidence =
      same.length === 1
        ? 65
        : Math.round(60 + 30 * share * Math.min(1, best.n / 3));
    return {
      projectId: best.h.projectId,
      clientId:
        best.h.clientId ??
        projectById.get(best.h.projectId ?? "")?.clientId ??
        null,
      confidence,
      reason: { code: "history", params: { count: best.n } },
    };
  }

  // 3. Projekt- eller klientnavn står i titlen
  for (const p of ctx.projects) {
    const name = normalizeTitle(p.name);
    if (name.length >= 3 && ` ${norm} `.includes(` ${name} `)) {
      return {
        projectId: p.id,
        clientId: p.clientId,
        confidence: 60,
        reason: { code: "nameInTitle", params: { name: p.name } },
      };
    }
  }
  for (const c of ctx.clients) {
    const name = normalizeTitle(c.name);
    if (name.length >= 3 && ` ${norm} `.includes(` ${name} `)) {
      // Har kunden kun ét aktivt projekt, er det det oplagte valg
      const own = ctx.projects.filter((p) => p.clientId === c.id);
      return {
        projectId: own.length === 1 ? own[0].id : null,
        clientId: c.id,
        confidence: own.length === 1 ? 55 : 50,
        reason: { code: "nameInTitle", params: { name: c.name } },
      };
    }
  }

  // 4. Ligner en tidligere post (ordoverlap)
  const titleTokens = tokens(title);
  let bestSim = 0;
  let bestEntry: HistoryEntry | null = null;
  for (const h of ctx.history) {
    if (!h.projectId && !h.clientId) continue;
    const sim = jaccard(titleTokens, tokens(h.description));
    if (sim > bestSim) {
      bestSim = sim;
      bestEntry = h;
    }
  }
  if (bestEntry && bestSim >= 0.5) {
    return {
      projectId: bestEntry.projectId,
      clientId:
        bestEntry.clientId ??
        projectById.get(bestEntry.projectId ?? "")?.clientId ??
        null,
      confidence: Math.round(40 + 20 * bestSim),
      reason: {
        code: "similarHistory",
        params: { description: bestEntry.description.slice(0, 60) },
      },
    };
  }

  return {
    projectId: null,
    clientId: null,
    confidence: 25,
    reason: { code: "noMatch" },
  };
}

function roundHours(ms: number): number {
  return Math.round((ms / 3_600_000) * 100) / 100;
}

function clamp(n: number): number {
  return Math.max(5, Math.min(99, Math.round(n)));
}

/** Slår sammenhængende aktivitet med samme label sammen */
export function mergeActivity(blocks: ActivityBlock[]): ActivityBlock[] {
  const sorted = [...blocks]
    .filter((b) => b.end.getTime() > b.start.getTime())
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  const out: ActivityBlock[] = [];
  for (const b of sorted) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.source === b.source &&
      prev.label === b.label &&
      b.start.getTime() - prev.end.getTime() <= ACTIVITY_GAP_MS
    ) {
      prev.end = new Date(Math.max(prev.end.getTime(), b.end.getTime()));
      if (!prev.title && b.title) prev.title = b.title;
    } else {
      out.push({ ...b });
    }
  }
  return out;
}

export function buildDaySuggestions(input: ScoreInput): DaySuggestion[] {
  const out: DaySuggestion[] = [];

  for (const ev of input.events) {
    const key = calendarKey(ev.id);
    if (input.decided.has(key)) continue;
    const ms = ev.end.getTime() - ev.start.getTime();
    if (ms < MIN_MINUTES * 60_000) continue;
    if (ev.responseStatus === "declined") continue;
    if (isAlreadyLogged(ev.start, ev.end, input.existing)) continue;

    let match: Match;
    const linked = ev.linkedProjectId
      ? input.projects.find((p) => p.id === ev.linkedProjectId)
      : undefined;
    if (linked) {
      match = {
        projectId: linked.id,
        clientId: linked.clientId,
        confidence: 95,
        reason: { code: "linkedProject", params: { name: linked.name } },
      };
    } else {
      match = matchTitle(ev.title, input);
    }

    let confidence = match.confidence;
    if (
      ev.responseStatus === "tentative" ||
      ev.responseStatus === "needsAction"
    )
      confidence -= 10;
    if (ms > 4 * 3_600_000) confidence -= 10;

    const suggestion: DaySuggestion = {
      key,
      source: "calendar",
      start: ev.start,
      end: ev.end,
      hours: roundHours(ms),
      description: ev.title.slice(0, 500),
      projectId: match.projectId,
      clientId: match.clientId,
      confidence: clamp(confidence),
      reason: match.reason,
    };

    // Samme møde i to synkede kalendere: vis det én gang (det sikreste)
    const title = normalizeTitle(ev.title);
    const copyIndex = out.findIndex(
      (s) =>
        s.source === "calendar" &&
        normalizeTitle(s.description) === title &&
        overlapMs(s.start, s.end, ev.start, ev.end) >
          Math.min(ms, s.end.getTime() - s.start.getTime()) / 2,
    );
    if (copyIndex >= 0) {
      if (out[copyIndex].confidence < suggestion.confidence) {
        out[copyIndex] = suggestion;
      }
      continue;
    }
    out.push(suggestion);
  }

  for (const block of mergeActivity(input.activity ?? [])) {
    const key = activityKey(block);
    if (input.decided.has(key)) continue;
    const ms = block.end.getTime() - block.start.getTime();
    if (ms < MIN_MINUTES * 60_000) continue;
    if (isAlreadyLogged(block.start, block.end, input.existing)) continue;
    // Overlapper en kalenderbegivenhed, vinder kalenderen
    if (
      out.some(
        (s) =>
          s.source === "calendar" &&
          overlapMs(s.start, s.end, block.start, block.end) > ms / 2,
      )
    )
      continue;

    const text = block.title ? `${block.label} ${block.title}` : block.label;
    const match = matchTitle(text, input);
    out.push({
      key,
      source: block.source,
      start: block.start,
      end: block.end,
      hours: roundHours(ms),
      description: (block.title || block.label).slice(0, 500),
      projectId: match.projectId,
      clientId: match.clientId,
      // Aktivitet er et svagere signal end en kalenderaftale
      confidence: clamp(match.confidence - 10),
      reason: match.reason,
    });
  }

  return markUntimedDuplicates(
    markOverlapsLogged(
      out.sort((a, b) => a.start.getTime() - b.start.getTime()),
      input.existing,
    ),
    input.untimed ?? [],
  );
}

/**
 * Et forslag, der overlapper allerede ført tid (også under halvdelen, som
 * ellers skjuler det), vises stadig, men føres aldrig automatisk. Det
 * dækker også tid, en tidligere kørsel har autoført: et møde, der stadig
 * var i gang ved første kørsel, kan ikke føres oven i den senere.
 */
export function markOverlapsLogged(
  suggestions: DaySuggestion[],
  existing: ExistingEntry[],
): DaySuggestion[] {
  return suggestions.map((s) => {
    const hit = existing.some((e) => {
      const span = entrySpan(e);
      return !!span && overlapMs(s.start, s.end, span.start, span.end) > 0;
    });
    if (!hit) return s;
    return {
      ...s,
      confidence: Math.min(s.confidence, UNTIMED_CAP),
      reason: { code: "overlapsLogged" },
      needsReview: true,
    };
  });
}

/**
 * Er der på dagen ført en post uden klokkeslæt på samme projekt eller med
 * samme tekst, kan forslaget være ført i forvejen. Det vises stadig, men
 * med lav sikkerhed og aldrig til autoføring. Kaldes igen efter AI-
 * forfining, fordi AI kan give et forslag et nyt projekt.
 */
export function markUntimedDuplicates(
  suggestions: DaySuggestion[],
  untimed: UntimedEntry[],
): DaySuggestion[] {
  if (untimed.length === 0) return suggestions;
  return suggestions.map((s) => {
    const title = normalizeTitle(s.description);
    const hit = untimed.some(
      (u) =>
        (u.projectId !== null && u.projectId === s.projectId) ||
        (u.clientId !== null && u.clientId === s.clientId) ||
        (!!title && !!u.description && normalizeTitle(u.description) === title),
    );
    if (!hit) return s;
    return {
      ...s,
      confidence: Math.min(s.confidence, UNTIMED_CAP),
      reason: { code: "loggedWithoutTime" },
      needsReview: true,
    };
  });
}

/**
 * Forslag, der må føres automatisk; tærskel null = aldrig. Kun forslag med
 * projekt eller kunde, uden mulig dobbeltføring, og aldrig to der overlapper
 * hinanden: ved overlap vinder det sikreste, resten venter på gennemgang.
 */
export function autoApplicable(
  suggestions: DaySuggestion[],
  threshold: number | null,
): DaySuggestion[] {
  if (threshold == null) return [];
  const candidates = suggestions
    .filter(
      (s) =>
        s.confidence >= threshold &&
        (s.projectId || s.clientId) &&
        !s.needsReview,
    )
    .sort(
      (a, b) =>
        b.confidence - a.confidence || a.start.getTime() - b.start.getTime(),
    );
  const chosen: DaySuggestion[] = [];
  for (const s of candidates) {
    if (chosen.some((c) => overlapMs(c.start, c.end, s.start, s.end) > 0)) {
      continue;
    }
    chosen.push(s);
  }
  return chosen.sort((a, b) => a.start.getTime() - b.start.getTime());
}
