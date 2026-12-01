import { and, desc, eq, gte, isNull, type SQL } from "drizzle-orm";
import type { db as dbType } from "@/lib/db";
import { emailThreads, tasks } from "@/lib/db/schema";

/**
 * Filteret for en nær-dublet (samme afsender og lignende emne inden for et
 * tidsrum). Fletningen må kun ramme en opgave i den organisation, hvis
 * AI-samtykke mailen allerede er behandlet under (#1355). Ellers kunne en
 * mail, som organisation A's model har læst, ende i en opgave i
 * organisation B, der ikke har givet samtykke.
 */
export function nearDuplicateWhere(params: {
  userId: string;
  orgId: string | null;
  subjectDomainHash: string;
  since: Date;
}): SQL | undefined {
  return and(
    eq(emailThreads.userId, params.userId),
    eq(emailThreads.subjectDomainHash, params.subjectDomainHash),
    gte(emailThreads.receivedDate, params.since),
    params.orgId
      ? eq(tasks.organizationId, params.orgId)
      : isNull(tasks.organizationId),
  );
}

/** Opgaven, en nær-dublet skal flettes ind i, i samme organisation */
export async function findNearDuplicateTaskId(
  database: typeof dbType,
  params: Parameters<typeof nearDuplicateWhere>[0],
): Promise<string | null> {
  const [row] = await database
    .select({ taskId: emailThreads.taskId })
    .from(emailThreads)
    .innerJoin(tasks, eq(tasks.id, emailThreads.taskId))
    .where(nearDuplicateWhere(params))
    .orderBy(desc(emailThreads.receivedDate))
    .limit(1);
  return row?.taskId ?? null;
}
