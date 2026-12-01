/**
 * Prototype (#1355): fanehistorik fra en fil, brugeren selv vælger i
 * Dagens forslag. Filen læses i browseren og gemmes ikke; kun de afledte
 * aktivitetsblokke (domæne, sidetitel, tidsrum) sendes med forespørgslen.
 *
 * Formater:
 * - Google Takeout `BrowserHistory.json`: `{ "Browser History": [{ title, url, time_usec }] }`
 * - En simpel liste: `[{ url, title?, time | start, end? }]` (ISO-tid eller ms)
 */

export interface BrowserVisit {
  url: string;
  title?: string;
  time: Date;
  /** Kendt sluttid (fx fra en extension); ellers indtil næste besøg */
  end?: Date;
}

export interface BrowserActivityBlock {
  source: "browser";
  label: string;
  title?: string;
  start: Date;
  end: Date;
}

/** Et besøg tæller højst så længe, hvis der ikke kommer et nyt */
const MAX_VISIT_MS = 15 * 60_000;
/** Besøg på samme domæne med højst så stor pause slås sammen */
const MERGE_GAP_MS = 5 * 60_000;
/** Kortere blokke er støj */
const MIN_BLOCK_MS = 60_000;
const MAX_BLOCKS = 500;

function toDate(value: unknown): Date | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value);
  }
  if (typeof value === "string" && value.trim()) {
    const asNumber = Number(value);
    const d = Number.isFinite(asNumber) ? new Date(asNumber) : new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function hostOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** Læser besøg fra de understøttede formater; ukendte rækker springes over */
export function parseBrowserHistory(json: unknown): BrowserVisit[] {
  const rows: unknown[] = Array.isArray(json)
    ? json
    : json &&
        typeof json === "object" &&
        Array.isArray((json as Record<string, unknown>)["Browser History"])
      ? ((json as Record<string, unknown>)["Browser History"] as unknown[])
      : [];

  const visits: BrowserVisit[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (typeof r.url !== "string") continue;
    const time =
      r.time_usec !== undefined
        ? toDate(Number(r.time_usec) / 1000)
        : toDate(r.time ?? r.start ?? r.visitTime);
    if (!time) continue;
    const end = toDate(r.end);
    visits.push({
      url: r.url,
      title: typeof r.title === "string" ? r.title : undefined,
      time,
      end: end && end > time ? end : undefined,
    });
  }
  return visits;
}

/**
 * Samler besøg til aktivitetsblokke pr. domæne. Et besøg varer til næste
 * besøg (højst 15 min) eller til sin kendte sluttid. Serveren klipper
 * blokkene til den valgte dag.
 */
export function visitsToActivity(
  visits: BrowserVisit[],
): BrowserActivityBlock[] {
  const sorted = visits
    .map((v) => ({ ...v, host: hostOf(v.url) }))
    .filter((v): v is BrowserVisit & { host: string } => v.host !== null)
    .sort((a, b) => a.time.getTime() - b.time.getTime());

  const blocks: (BrowserActivityBlock & { titles: Map<string, number> })[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const visit = sorted[i];
    const next = sorted[i + 1];
    const start = visit.time.getTime();
    const end =
      visit.end?.getTime() ??
      Math.min(start + MAX_VISIT_MS, next ? next.time.getTime() : Infinity);
    if (end <= start) continue;

    const last = blocks[blocks.length - 1];
    if (
      last &&
      last.label === visit.host &&
      start - last.end.getTime() <= MERGE_GAP_MS
    ) {
      last.end = new Date(Math.max(last.end.getTime(), end));
    } else {
      blocks.push({
        source: "browser",
        label: visit.host.slice(0, 120),
        start: new Date(start),
        end: new Date(end),
        titles: new Map(),
      });
    }
    const title = visit.title?.trim();
    if (title) {
      const current = blocks[blocks.length - 1];
      current.titles.set(title, (current.titles.get(title) ?? 0) + 1);
    }
  }

  return blocks
    .filter((b) => b.end.getTime() - b.start.getTime() >= MIN_BLOCK_MS)
    .map(({ titles, ...block }) => {
      // Den hyppigste sidetitel beskriver blokken bedst
      const [title] =
        [...titles.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
      return title ? { ...block, title: title.slice(0, 200) } : block;
    });
}

/**
 * Blokke, der kan røre den valgte kalenderdag i enhver tidszone
 * (UTC-12 til UTC+14), højst så mange som serveren tager imod. Serveren
 * klipper dem præcist til dagen.
 */
export function browserActivityForDay(
  visits: BrowserVisit[],
  date: string,
): BrowserActivityBlock[] {
  const midnight = new Date(`${date}T00:00:00Z`).getTime();
  const from = midnight - 14 * 3_600_000;
  const to = midnight + 36 * 3_600_000;
  const near = visits.filter((v) => {
    const t = v.time.getTime();
    return t >= from - MAX_VISIT_MS && t < to;
  });
  return visitsToActivity(near)
    .filter((b) => b.end.getTime() > from && b.start.getTime() < to)
    .slice(0, MAX_BLOCKS);
}
