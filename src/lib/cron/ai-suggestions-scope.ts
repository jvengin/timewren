import { and, eq, isNull, type SQL } from "drizzle-orm";
import { tasks } from "@/lib/db/schema";

/**
 * Hvilke af brugerens opgaver morgenens AI-forslag (cron ai-suggestions)
 * må sende til AI (#1355). Med en organisation: kun dens opgaver, under
 * dens samtykke. Uden organisation (fx fjernet fra en org): kun brugerens
 * egne opgaver uden organisation, aldrig opgaver fra en organisation,
 * brugeren har forladt. De ville ellers gå til brugerens egen nøgle uden
 * organisationens samtykke.
 */
export function aiSuggestionTaskScope(
  userId: string,
  orgId: string | null,
): SQL {
  return and(
    eq(tasks.userId, userId),
    orgId ? eq(tasks.organizationId, orgId) : isNull(tasks.organizationId),
  ) as SQL;
}
