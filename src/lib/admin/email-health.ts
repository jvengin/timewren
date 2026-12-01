import { type SQL, sql } from "drizzle-orm";
import { sentEmails } from "@/lib/db/schema";

/**
 * Mail health for the admin panel reads sent_emails: the logger
 * (src/lib/email/logger.ts) writes one row per tracked send, and the Resend
 * webhook updates latest_status (delivered, opened, clicked, bounced,
 * complained, failed, delivery_delayed). The older email_delivery_logs table
 * is never written, so monitoring built on it always showed 0 failures.
 *
 * The admin views group the Resend statuses into four buckets.
 */
export const EMAIL_STATUS_GROUPS = {
  sent: ["sent", "delivery_delayed"],
  delivered: ["delivered", "opened", "clicked"],
  bounced: ["bounced"],
  failed: ["failed", "complained"],
} as const;

export type EmailStatusGroup = keyof typeof EMAIL_STATUS_GROUPS;

export function emailStatusGroup(
  status: string | null | undefined,
): EmailStatusGroup {
  for (const [group, statuses] of Object.entries(EMAIL_STATUS_GROUPS)) {
    if ((statuses as readonly string[]).includes(status ?? "")) {
      return group as EmailStatusGroup;
    }
  }
  return "sent";
}

/** SQL filter for one bucket on sent_emails.latest_status. */
export function emailStatusGroupFilter(group: EmailStatusGroup): SQL {
  if (group === "sent") {
    // Unknown statuses count as sent, like emailStatusGroup().
    const known = [
      ...EMAIL_STATUS_GROUPS.delivered,
      ...EMAIL_STATUS_GROUPS.bounced,
      ...EMAIL_STATUS_GROUPS.failed,
    ];
    return sql`${sentEmails.latestStatus} NOT IN (${sql.join(
      known.map((s) => sql`${s}`),
      sql`, `,
    )})`;
  }
  return sql`${sentEmails.latestStatus} IN (${sql.join(
    EMAIL_STATUS_GROUPS[group].map((s) => sql`${s}`),
    sql`, `,
  )})`;
}

/** Bounced plus failed/complained: what counts against mail health. */
export const emailProblemFilter: SQL = sql`${sentEmails.latestStatus} IN (${sql.join(
  [...EMAIL_STATUS_GROUPS.bounced, ...EMAIL_STATUS_GROUPS.failed].map(
    (s) => sql`${s}`,
  ),
  sql`, `,
)})`;

export function summarizeEmailStatuses(
  rows: { status: string | null; count: number | string }[],
): Record<EmailStatusGroup, number> {
  const summary: Record<EmailStatusGroup, number> = {
    sent: 0,
    delivered: 0,
    bounced: 0,
    failed: 0,
  };
  for (const row of rows) {
    summary[emailStatusGroup(row.status)] += Number(row.count);
  }
  return summary;
}
