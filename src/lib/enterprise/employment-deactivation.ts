import { and, eq, inArray, isNotNull, lt } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "@/lib/db/schema";
import { logOrgAudit } from "@/lib/org-audit";
import { copenhagenToday } from "@/lib/time/copenhagen";

// Server-only: writes the org audit log. Kept apart from employment.ts, which
// client code imports for its pure date helpers.

type Db = PostgresJsDatabase<typeof schema>;

/**
 * Dagligt (cron): profiler med passeret fratrædelsesdato sættes inaktive —
 * kun i orgs med enterprise-modulet. Idempotent (kun aktive rækker rammes),
 * data bevares, og hver deaktivering audit-logges (aktør = medarbejderen
 * selv, metadata.source = "system", da actor_id er NOT NULL → users).
 */
export async function deactivateEndedEmployments(
  db: Db,
  today: string = copenhagenToday(),
): Promise<number> {
  const enterpriseOrgs = await db.query.organizationModules.findMany({
    where: and(
      eq(schema.organizationModules.moduleKey, "enterprise"),
      eq(schema.organizationModules.isEnabled, true),
    ),
    columns: { organizationId: true },
  });
  const orgIds = enterpriseOrgs.map((o) => o.organizationId);
  if (orgIds.length === 0) return 0;

  const rows = await db
    .update(schema.employeeProfiles)
    .set({ isActive: false, updatedAt: new Date() })
    .where(
      and(
        inArray(schema.employeeProfiles.organizationId, orgIds),
        eq(schema.employeeProfiles.isActive, true),
        isNotNull(schema.employeeProfiles.endDate),
        lt(schema.employeeProfiles.endDate, today),
      ),
    )
    .returning({
      id: schema.employeeProfiles.id,
      organizationId: schema.employeeProfiles.organizationId,
      userId: schema.employeeProfiles.userId,
      endDate: schema.employeeProfiles.endDate,
    });
  for (const row of rows) {
    await logOrgAudit(
      db,
      row.organizationId,
      row.userId,
      "employee_profile_deactivated",
      {
        targetUserId: row.userId,
        metadata: {
          profileId: row.id,
          source: "system",
          cron: "vacation-year-rollover",
          endDate: row.endDate,
        },
      },
    );
  }
  return rows.length;
}
