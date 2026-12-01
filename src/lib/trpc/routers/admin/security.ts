import { and, count, desc, eq, gte, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { SECURITY_AUDIT_ACTIONS } from "@/lib/admin/audit-actions";
import { adminActivityLogs, sessions, users } from "@/lib/db/schema";
import { adminProcedure, router } from "../../trpc";
import { logAdminAction } from "./shared";

/**
 * Security dashboard: looks at session patterns, banned / flagged users,
 * and impersonation activity to surface signals that deserve admin
 * attention.
 *
 * We don't track failed login attempts directly (Better-Auth doesn't
 * persist them by default), but we can still provide meaningful signal
 * from what we have.
 */
export const adminSecurityRouter = router({
  getOverview: adminProcedure
    .input(
      z.object({
        daysBack: z.number().min(1).max(90).default(14),
      }),
    )
    .query(async ({ ctx, input }) => {
      await logAdminAction(
        ctx.db,
        ctx.session.user.id,
        "view_security_overview",
        null,
        { daysBack: input.daysBack },
        ctx.headers,
      );

      const since = new Date();
      since.setDate(since.getDate() - input.daysBack);
      const now = new Date();

      const [
        totalSessions,
        activeSessions,
        uniqueLoginUsers,
        bannedUsers,
        flaggedUsers,
        impersonationSessions,
        recentLogins,
        topIps,
      ] = await Promise.all([
        ctx.db
          .select({ count: count() })
          .from(sessions)
          .where(gte(sessions.createdAt, since)),
        ctx.db
          .select({ count: count() })
          .from(sessions)
          .where(and(gte(sessions.expiresAt, now))),
        ctx.db
          .select({
            count: sql<number>`count(distinct ${sessions.userId})`,
          })
          .from(sessions)
          .where(gte(sessions.createdAt, since)),
        ctx.db
          .select({ count: count() })
          .from(users)
          .where(eq(users.banned, true)),
        ctx.db
          .select({ count: count() })
          .from(users)
          .where(eq(users.isFlagged, true)),
        ctx.db
          .select({
            id: sessions.id,
            userId: sessions.userId,
            impersonatedBy: sessions.impersonatedBy,
            ipAddress: sessions.ipAddress,
            userAgent: sessions.userAgent,
            createdAt: sessions.createdAt,
          })
          .from(sessions)
          .where(
            and(
              isNotNull(sessions.impersonatedBy),
              gte(sessions.createdAt, since),
            ),
          )
          .orderBy(desc(sessions.createdAt))
          .limit(20),
        ctx.db
          .select({
            id: sessions.id,
            userId: sessions.userId,
            ipAddress: sessions.ipAddress,
            userAgent: sessions.userAgent,
            createdAt: sessions.createdAt,
            userName: users.name,
            userEmail: users.email,
            userRole: users.role,
          })
          .from(sessions)
          .leftJoin(users, eq(sessions.userId, users.id))
          .where(gte(sessions.createdAt, since))
          .orderBy(desc(sessions.createdAt))
          .limit(50),
        ctx.db
          .select({
            ipAddress: sessions.ipAddress,
            loginCount: count(),
            uniqueUsers: sql<number>`count(distinct ${sessions.userId})`,
          })
          .from(sessions)
          .where(
            and(gte(sessions.createdAt, since), isNotNull(sessions.ipAddress)),
          )
          .groupBy(sessions.ipAddress)
          .orderBy(desc(count()))
          .limit(10),
      ]);

      // Identify "shared IPs": single IP with multiple distinct users.
      // Could be a shared office, or could be a flag.
      const sharedIps = topIps.filter((row) => Number(row.uniqueUsers) > 1);

      return {
        summary: {
          totalSessions: Number(totalSessions[0]?.count ?? 0),
          activeSessions: Number(activeSessions[0]?.count ?? 0),
          uniqueLoginUsers: Number(uniqueLoginUsers[0]?.count ?? 0),
          bannedUsers: Number(bannedUsers[0]?.count ?? 0),
          flaggedUsers: Number(flaggedUsers[0]?.count ?? 0),
          impersonationCount: impersonationSessions.length,
          sharedIpCount: sharedIps.length,
        },
        impersonationSessions,
        recentLogins,
        topIps,
        sharedIps,
      };
    }),

  /**
   * Recent admin actions that modify security state (ban, flag, verify,
   * impersonate, delete user, change role, etc.)
   */
  getSecurityAuditTrail: adminProcedure
    .input(
      z.object({
        daysBack: z.number().min(1).max(90).default(14),
        limit: z.number().min(1).max(200).default(50),
      }),
    )
    .query(async ({ ctx, input }) => {
      const since = new Date();
      since.setDate(since.getDate() - input.daysBack);

      const securityActions = SECURITY_AUDIT_ACTIONS;

      return ctx.db
        .select({
          id: adminActivityLogs.id,
          action: adminActivityLogs.action,
          adminUserId: adminActivityLogs.adminUserId,
          targetUserId: adminActivityLogs.targetUserId,
          details: adminActivityLogs.details,
          ipAddress: adminActivityLogs.ipAddress,
          userAgent: adminActivityLogs.userAgent,
          createdAt: adminActivityLogs.createdAt,
          adminName: users.name,
          adminEmail: users.email,
        })
        .from(adminActivityLogs)
        .leftJoin(users, eq(adminActivityLogs.adminUserId, users.id))
        .where(
          and(
            gte(adminActivityLogs.createdAt, since),
            sql`${adminActivityLogs.action} IN (${sql.join(
              securityActions.map((a) => sql`${a}`),
              sql`, `,
            )})`,
          ),
        )
        .orderBy(desc(adminActivityLogs.createdAt))
        .limit(input.limit);
    }),
});
