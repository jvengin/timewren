import { type SQL, sql } from "drizzle-orm";

export type ListUsersSort = "created" | "name" | "lastActive";

/**
 * The admin user list page (#1369).
 *
 * The page of users is chosen first (filter, sort, LIMIT/OFFSET), and the
 * client, project and time-entry counts plus the last session are looked up
 * only for those rows, through the `user_id` / `"userId"` indexes. The old
 * query grouped the whole `clients`, `projects`, `time_entries` and `session`
 * tables on every call, so it got slower with every time entry anyone saved.
 *
 * Sorting by last activity still needs the last session for every matching
 * user, but as an index lookup per user instead of a scan of all sessions.
 * `"user".id` breaks ties so the page and its final ordering agree.
 */
export function listUsersPageQuery(opts: {
  whereClause: SQL | undefined;
  sortBy: ListUsersSort;
  sortDir: "asc" | "desc";
  limit: number;
  offset: number;
}): SQL {
  const dir = opts.sortDir === "asc" ? sql`ASC` : sql`DESC`;
  const byLastActive = opts.sortBy === "lastActive";
  const lastSession = (userId: SQL) =>
    sql`(SELECT MAX(se."createdAt") FROM session se WHERE se."userId" = ${userId})`;

  const innerSort = byLastActive
    ? sql`last_active`
    : opts.sortBy === "name"
      ? sql`"user".name`
      : sql`"user"."createdAt"`;
  const outerSort = byLastActive
    ? sql`page.last_active`
    : opts.sortBy === "name"
      ? sql`page.name`
      : sql`page."createdAt"`;

  return sql`
    WITH page AS (
      SELECT
        "user".id, "user".name, "user"."createdAt",
        "user"."onboarding_completed" AS onboarding_completed,
        "user".role, "user".is_flagged, "user".flagged_reason,
        "user"."flagged_at", "user".is_demo,
        sub.founding_tier,
        ${byLastActive ? lastSession(sql`"user".id`) : sql`NULL::timestamp`} AS last_active
      FROM "user"
      LEFT JOIN subscriptions sub ON sub.user_id = "user".id
      ${opts.whereClause ? sql`WHERE ${opts.whereClause}` : sql``}
      ORDER BY ${innerSort} ${dir} NULLS LAST, "user".id ${dir}
      LIMIT ${opts.limit}
      OFFSET ${opts.offset}
    )
    SELECT
      page.id, page.name, page."createdAt", page.onboarding_completed,
      page.role, page.is_flagged, page.flagged_reason, page."flagged_at",
      page.is_demo, page.founding_tier,
      (SELECT COUNT(*) FROM clients c WHERE c.user_id = page.id) AS client_count,
      (SELECT COUNT(*) FROM projects p WHERE p.user_id = page.id) AS project_count,
      (SELECT COUNT(*) FROM time_entries te WHERE te.user_id = page.id) AS time_entry_count,
      ${byLastActive ? sql`page.last_active` : lastSession(sql`page.id`)} AS last_active
    FROM page
    ORDER BY ${outerSort} ${dir} NULLS LAST, page.id ${dir}
  `;
}
