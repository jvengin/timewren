import { eq } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { withImpersonator } from "@/lib/admin/impersonation-context";
import type * as schema from "@/lib/db/schema";
import { orgAuditLogs, users } from "@/lib/db/schema";
import type { OrgAuditAction } from "@/lib/org-audit-actions";

/**
 * Organisationens hændelseslog (org_audit_logs).
 *
 * RETENTION (#466): Loggen er append-only og SLETTES ALDRIG automatisk.
 * Tidsregistreringsloven kræver 5 års opbevaring af registreringer og et
 * uforanderligt spor på rettelser; for en offentlig arbejdsgiver med
 * persondata om sygdom er "hvem/hvornår/hvad" desuden dokumentationskrav.
 * Der findes derfor intet `expiresAt`-felt og ingen oprydnings-cron for
 * tabellen — kun sletning af hele organisationen (FK cascade) fjerner rækker.
 * Tilføj ALDRIG et cleanup-job der rører org_audit_logs uden at undtage
 * alle enterprise-actions og respektere 5-års-grænsen.
 *
 * RETENTION VS. GDPR (#479): actor_id (og timesheet_week_events.user_id)
 * er ON DELETE SET NULL, og `actor_label` bærer et tekst-snapshot af
 * aktørens navn/e-mail på hændelsestidspunktet. Hård brugersletning
 * (deleteUserAccountCompletely) sletter IKKE rækkerne — den NULLer
 * referencen og anonymiserer labelen til DELETED_USER_LABEL.
 *
 * ANONYMISERINGSPOLITIK ved brugersletning:
 *  - actor_id / user_id  -> NULL, *_label -> "Slettet bruger"
 *  - target_email        -> "Slettet bruger" hvor target_user_id = brugeren
 *  - target_user_id      -> BEVARES (opakt id uden FK; binder hændelser om
 *                           samme person sammen, ingen PII i sig selv)
 *  - metadata            -> IKKE anonymiseret: må kun indeholde før/efter-
 *                           diffs af fagdata (timer, datoer, roller, id'er).
 *                           Skriv ALDRIG navn/e-mail/CPR/fritekst om personer
 *                           i metadata — brug target_email/targetUserId.
 */

/** Label der erstatter navn/e-mail når brugeren er slettet (#479). */
export const DELETED_USER_LABEL = "Slettet bruger";

/**
 * Tekst-snapshot af en bruger til audit-rækker: "Navn (e-mail)", eller det
 * der findes. Spejler backfill-udtrykket i drizzle/0104_audit_retention.sql.
 */
export function formatUserLabel(
  user: { name?: string | null; email?: string | null } | null | undefined,
): string | null {
  if (!user) return null;
  const name = user.name?.trim() || null;
  const email = user.email?.trim() || null;
  if (name && email) return `${name} (${email})`;
  return name ?? email;
}

/** Slår navn/e-mail op på en bruger og formaterer som label; null hvis ukendt. */
export async function resolveUserLabel(
  db: Pick<PostgresJsDatabase<typeof schema>, "select">,
  userId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return formatUserLabel(row);
}

export {
  AUDIT_ACTION_CATEGORY,
  AUDIT_ACTION_LABELS,
  AUDIT_CATEGORY_LABELS,
  actionsInCategory,
  type OrgAuditAction,
  type OrgAuditCategory,
} from "@/lib/org-audit-actions";

/** Let før/efter-diff: kun felter der faktisk ændrede sig */
export function auditDiff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, { from: unknown; to: unknown }> {
  const diff: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(after)) {
    const a = before[key];
    const b = after[key];
    const norm = (v: unknown) =>
      v instanceof Date ? v.toISOString() : (v ?? null);
    if (JSON.stringify(norm(a)) !== JSON.stringify(norm(b))) {
      diff[key] = { from: norm(a), to: norm(b) };
    }
  }
  return diff;
}

/**
 * Plukker `keys` fra en række, så et diff kun omfatter felter brugeren
 * faktisk kan ændre (ikke updatedAt, id, organizationId …).
 */
export function pickAuditFields<T extends Record<string, unknown>>(
  row: T | null | undefined,
  keys: readonly (keyof T & string)[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!row) return out;
  for (const key of keys) out[key] = row[key];
  return out;
}

/**
 * Både db-klienten og en transaktion (`tx`) accepteres — enterprise-actions
 * skal skrives i SAMME transaktion som mutationen, så loggen aldrig
 * kan vise en ændring der blev rullet tilbage (eller omvendt).
 */
export type AuditDb = Pick<
  PostgresJsDatabase<typeof schema>,
  "insert" | "select"
>;

export async function logOrgAudit(
  db: AuditDb,
  orgId: string,
  actorId: string,
  action: OrgAuditAction,
  extra?: {
    targetEmail?: string;
    targetUserId?: string;
    metadata?: Record<string, unknown>;
    /** Snapshot af aktørens navn/e-mail; slås op hvis ikke angivet (#479) */
    actorLabel?: string | null;
  },
): Promise<void> {
  try {
    const actorLabel =
      extra?.actorLabel !== undefined
        ? extra.actorLabel
        : await resolveUserLabel(db, actorId);
    await db.insert(orgAuditLogs).values({
      organizationId: orgId,
      actorId,
      actorLabel,
      action,
      targetEmail: extra?.targetEmail,
      targetUserId: extra?.targetUserId,
      // Who really acted when support is logged in as the user (#1375).
      metadata: withImpersonator(extra?.metadata),
    });
  } catch (error) {
    // Uden for en transaktion: log og gå videre (mutationen er sket).
    // Inde i en transaktion: Postgres har allerede markeret tx'en som
    // fejlet, så commit afvises — mutationen rulles tilbage sammen med loggen.
    console.error("[org-audit] Failed to log:", error);
  }
}
