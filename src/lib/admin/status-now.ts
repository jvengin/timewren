export const STATUS_HOUR_MS = 60 * 60 * 1000;
export const DESKTOP_RECENT_HOURS = 7 * 24;
export const DESKTOP_STALE_HOURS = 24;
export const ELECTRIC_TIMEOUT_MS = 3000;
/** Bounces only turn mail amber from this many in 24 hours... */
export const BOUNCE_MIN_COUNT = 3;
/** ...and only when they are more than this share of the mail sent then. */
export const BOUNCE_MAX_RATE = 0.05;

interface StatusCounts {
  silent: number;
  failedCrons: number;
  partialCrons: number;
  bounces: number;
  sentMails: number;
  complaints: number;
  failedWebhooks: number;
  reviewWebhooks: number;
  findings: number;
  criticalFindings: number;
  electric: "off" | "unhealthy" | "healthy";
  staleDesktop: number;
  recentDesktop: number;
}

/**
 * One bounce is noise on an instance that sends mail all day. Amber needs at
 * least {@link BOUNCE_MIN_COUNT} bounces that are also more than
 * {@link BOUNCE_MAX_RATE} of the mail sent in the same 24 hours.
 */
export function bouncesNeedAttention({
  bounces,
  sentMails,
}: Pick<StatusCounts, "bounces" | "sentMails">): boolean {
  if (bounces < BOUNCE_MIN_COUNT) return false;
  return sentMails <= 0 || bounces / sentMails > BOUNCE_MAX_RATE;
}

export function classifyStatusNow(counts: StatusCounts) {
  const grade = (critical: number, warning = 0): "red" | "amber" | "green" =>
    critical > 0 ? "red" : warning > 0 ? "amber" : "green";

  const signals = {
    cron: grade(counts.silent + counts.failedCrons, counts.partialCrons),
    mail: grade(counts.complaints, Number(bouncesNeedAttention(counts))),
    billing: grade(counts.failedWebhooks, counts.reviewWebhooks),
    stability: grade(counts.criticalFindings, counts.findings),
    electric:
      counts.electric === "off"
        ? "off"
        : grade(Number(counts.electric === "unhealthy")),
    // Informational only: a device nobody opened yesterday is normal
    // (weekends, part-time users), and the contact time measures activity,
    // not sync health, so it never changes the overall colour.
    desktop: counts.recentDesktop === 0 ? "off" : "info",
  } as const;
  const grades: string[] = Object.values(signals);
  return {
    signals,
    overall: grade(
      Number(grades.includes("red")),
      Number(grades.includes("amber")),
    ),
  };
}

export async function probeElectric(): Promise<StatusCounts["electric"]> {
  const base = process.env.ELECTRIC_URL;
  if (!base && !process.env.ELECTRIC_SECRET) return "off";
  if (!base || !process.env.ELECTRIC_SECRET) return "unhealthy";
  try {
    const response = await fetch(
      new URL(`${base.replace(/\/$/, "")}/v1/health`),
      {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(ELECTRIC_TIMEOUT_MS),
      },
    );
    await response.body?.cancel();
    return response.ok ? "healthy" : "unhealthy";
  } catch {
    return "unhealthy";
  }
}
