import { and, count, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import {
  type CronOverviewDbRow,
  cronOverviewQuery,
  toCronOverview,
} from "@/lib/admin/cron-overview";
import {
  emailProblemFilter,
  summarizeEmailStatuses,
} from "@/lib/admin/email-health";
import {
  classifyStatusNow,
  DESKTOP_RECENT_HOURS,
  DESKTOP_STALE_HOURS,
  probeElectric,
  STATUS_HOUR_MS,
} from "@/lib/admin/status-now";
import { EXPECTED_JOB_NAMES, isJobSilent } from "@/lib/cron/expected-schedule";
import {
  cronLogCutoff,
  getCronLogRetentionDays,
} from "@/lib/cron/log-retention";
import {
  cronJobLogs,
  desktopDevices,
  emailEvents,
  sentEmails,
  sessions,
  stabilityFindings,
  timerStates,
  webhookEvents,
} from "@/lib/db/schema";
import { adminProcedure, router, supporterProcedure } from "../../trpc";
import { logAdminAction } from "./shared";

export const adminMonitoringRouter = router({
  getStatusNow: adminProcedure.query(async ({ ctx }) => {
    const now = Date.now();
    const ago = (hours: number) => new Date(now - hours * STATUS_HOUR_MS);
    const since = ago(24);
    const [runs, mail, sent, billing, stability, desktop, electric] =
      await Promise.all([
        // Same bounded LATERAL lookup as the cron overview (#1367): one
        // index probe per job on (job_name, started_at) inside the retention
        // window, instead of sorting every logged run on each refresh.
        ctx.db.execute(
          cronOverviewQuery(
            EXPECTED_JOB_NAMES,
            new Date(now),
            cronLogCutoff(new Date(now)),
          ),
        ),
        ctx.db
          .select({
            status: emailEvents.eventType,
            total:
              sql<number>`count(distinct ${emailEvents.resendEmailId})`.mapWith(
                Number,
              ),
          })
          .from(emailEvents)
          .where(
            and(
              gte(emailEvents.occurredAt, since),
              inArray(emailEvents.eventType, ["bounced", "complained"]),
            ),
          )
          .groupBy(emailEvents.eventType),
        ctx.db
          .select({ total: count() })
          .from(sentEmails)
          .where(gte(sentEmails.sentAt, since)),
        ctx.db
          .select({ status: webhookEvents.status, total: count() })
          .from(webhookEvents)
          .where(
            and(
              gte(webhookEvents.processedAt, since),
              inArray(webhookEvents.source, ["stripe", "alunta"]),
              inArray(webhookEvents.status, ["error", "needs_review"]),
            ),
          )
          .groupBy(webhookEvents.status),
        ctx.db
          .select({ severity: stabilityFindings.severity, total: count() })
          .from(stabilityFindings)
          .where(eq(stabilityFindings.status, "open"))
          .groupBy(stabilityFindings.severity),
        ctx.db
          .select({
            recent: count(),
            stale:
              sql<number>`count(*) filter (where ${lt(desktopDevices.lastSyncAt, ago(DESKTOP_STALE_HOURS))})`.mapWith(
                Number,
              ),
          })
          .from(desktopDevices)
          .where(gte(desktopDevices.lastSyncAt, ago(DESKTOP_RECENT_HOURS))),
        probeElectric(),
      ]);

    const jobs = toCronOverview(
      EXPECTED_JOB_NAMES,
      runs as unknown as CronOverviewDbRow[],
    );
    const silent = jobs.filter(({ jobName, lastRunAt }) => {
      // ai-suggestions runs Monday to Friday.
      if (jobName === "ai-suggestions" && lastRunAt)
        return now - lastRunAt.getTime() > 96 * STATUS_HOUR_MS;
      return isJobSilent(jobName, lastRunAt);
    }).length;
    const counts = {
      silent,
      failedCrons: jobs.filter((job) => job.lastStatus === "error").length,
      partialCrons: jobs.filter((job) => job.lastStatus === "partial").length,
      bounces: mail.find((row) => row.status === "bounced")?.total ?? 0,
      sentMails: sent[0]?.total ?? 0,
      complaints: mail.find((row) => row.status === "complained")?.total ?? 0,
      failedWebhooks: billing.find((row) => row.status === "error")?.total ?? 0,
      reviewWebhooks:
        billing.find((row) => row.status === "needs_review")?.total ?? 0,
      findings: stability.reduce((total, row) => total + row.total, 0),
      criticalFindings:
        stability.find((row) => row.severity === "critical")?.total ?? 0,
      electric,
      recentDesktop: desktop[0]?.recent ?? 0,
      staleDesktop: desktop[0]?.stale ?? 0,
    };
    return { ...classifyStatusNow(counts), counts };
  }),

  // ============================================
  // Cron Job Monitoring
  // ============================================

  getCronJobLogs: adminProcedure
    .input(
      z.object({
        limit: z.number().min(1).max(100).default(50),
        offset: z.number().min(0).default(0),
        jobName: z.string().optional(),
        status: z.enum(["success", "error", "partial"]).optional(),
        // The cron page's run panel polls every 30 s and needs only the
        // latest runs: skip the audit row, COUNT(*) and DISTINCT job_name,
        // which scan the whole table (same bounded read as before #1365).
        runsOnly: z.boolean().default(false),
      }),
    )
    .query(async ({ ctx, input }) => {
      const conditions = [];
      if (input.jobName) {
        conditions.push(eq(cronJobLogs.jobName, input.jobName));
      }
      if (input.status) {
        conditions.push(eq(cronJobLogs.status, input.status));
      }

      const whereClause =
        conditions.length > 0 ? and(...conditions) : undefined;

      const readLogs = () =>
        ctx.db
          .select()
          .from(cronJobLogs)
          .where(whereClause)
          .orderBy(desc(cronJobLogs.startedAt))
          .limit(input.limit)
          .offset(input.offset);

      if (input.runsOnly) {
        return {
          logs: await readLogs(),
          total: null,
          jobNames: null,
          limit: input.limit,
          offset: input.offset,
        };
      }

      // Log this action
      await logAdminAction(
        ctx.db,
        ctx.session.user.id,
        "view_cron_job_logs",
        null,
        { limit: input.limit, jobName: input.jobName },
        ctx.headers,
      );

      const logs = await readLogs();

      const totalQuery = ctx.db.select({ count: count() }).from(cronJobLogs);
      const totalCount = whereClause
        ? await totalQuery.where(whereClause)
        : await totalQuery;

      // Get unique job names for filter dropdown
      const jobNames = await ctx.db
        .selectDistinct({ jobName: cronJobLogs.jobName })
        .from(cronJobLogs);

      return {
        logs,
        total: totalCount[0]?.count ?? 0,
        jobNames: jobNames.map((j) => j.jobName),
        limit: input.limit,
        offset: input.offset,
      };
    }),

  // ============================================
  // Active Sessions Monitoring
  // Supporters can view
  // ============================================

  getActiveSessions: supporterProcedure.query(async ({ ctx }) => {
    // Log this action
    await logAdminAction(
      ctx.db,
      ctx.session.user.id,
      "view_active_sessions",
      null,
      null,
      ctx.headers,
    );

    const now = new Date();
    const last24Hours = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    // Get active sessions (not expired)
    const [activeCount, recentActivity, activeTimers] = await Promise.all([
      ctx.db
        .select({ count: count() })
        .from(sessions)
        .where(gte(sessions.expiresAt, now)),

      // Sessions created in last 24 hours
      ctx.db
        .select({ count: count() })
        .from(sessions)
        .where(gte(sessions.createdAt, last24Hours)),

      // Active timers
      ctx.db
        .select({ count: count() })
        .from(timerStates)
        .where(eq(timerStates.isRunning, true)),
    ]);

    return {
      activeSessions: activeCount[0]?.count ?? 0,
      sessionsLast24Hours: recentActivity[0]?.count ?? 0,
      activeTimers: activeTimers[0]?.count ?? 0,
    };
  }),

  // ============================================
  // System Health
  // ============================================

  getSystemHealth: supporterProcedure.query(async ({ ctx }) => {
    const twentyFourHoursAgo = new Date();
    twentyFourHoursAgo.setHours(twentyFourHoursAgo.getHours() - 24);

    const [cronResults, emailResults, sessionResults] = await Promise.all([
      // Last 10 cron jobs
      ctx.db
        .select({
          status: cronJobLogs.status,
          count: count(),
        })
        .from(cronJobLogs)
        .where(gte(cronJobLogs.startedAt, twentyFourHoursAgo))
        .groupBy(cronJobLogs.status),
      // Email delivery last 24h
      ctx.db
        .select({
          status: sentEmails.latestStatus,
          count: count(),
        })
        .from(sentEmails)
        .where(gte(sentEmails.sentAt, twentyFourHoursAgo))
        .groupBy(sentEmails.latestStatus),
      // Active sessions
      ctx.db
        .select({ count: count() })
        .from(sessions)
        .where(gte(sessions.expiresAt, new Date())),
    ]);

    const cronTotal = cronResults.reduce((s, r) => s + Number(r.count), 0);
    const cronErrors = cronResults.find((r) => r.status === "error");
    const cronErrorCount = Number(cronErrors?.count ?? 0);

    const emailTotal = emailResults.reduce((s, r) => s + Number(r.count), 0);
    const emailSummary = summarizeEmailStatuses(emailResults);
    const emailFailCount = emailSummary.failed + emailSummary.bounced;

    const cronHealthPct =
      cronTotal > 0
        ? Math.round(((cronTotal - cronErrorCount) / cronTotal) * 100)
        : 100;
    const emailHealthPct =
      emailTotal > 0
        ? Math.round(((emailTotal - emailFailCount) / emailTotal) * 100)
        : 100;

    const overallScore = Math.round((cronHealthPct + emailHealthPct) / 2);

    return {
      overallScore,
      cronHealthPct,
      emailHealthPct,
      cronTotal,
      cronErrors: cronErrorCount,
      emailTotal,
      emailFails: emailFailCount,
      activeSessions: Number(sessionResults[0]?.count ?? 0),
      status:
        overallScore >= 90
          ? ("healthy" as const)
          : overallScore >= 70
            ? ("degraded" as const)
            : ("unhealthy" as const),
    };
  }),

  getErrorSummary: supporterProcedure
    .input(z.object({ daysBack: z.number().min(1).max(90).default(7) }))
    .query(async ({ ctx, input }) => {
      const since = new Date();
      since.setDate(since.getDate() - input.daysBack);

      const [cronErrors, emailErrors] = await Promise.all([
        ctx.db
          .select({
            jobName: cronJobLogs.jobName,
            errorMessage: cronJobLogs.errorMessage,
            count: count(),
            lastOccurrence: sql<Date>`MAX(${cronJobLogs.startedAt})`.mapWith(
              cronJobLogs.startedAt,
            ),
          })
          .from(cronJobLogs)
          .where(
            and(
              gte(cronJobLogs.startedAt, since),
              eq(cronJobLogs.status, "error"),
            ),
          )
          .groupBy(cronJobLogs.jobName, cronJobLogs.errorMessage),
        ctx.db
          .select({
            status: sentEmails.latestStatus,
            count: count(),
            lastOccurrence: sql<Date>`MAX(${sentEmails.sentAt})`.mapWith(
              sentEmails.sentAt,
            ),
          })
          .from(sentEmails)
          .where(and(gte(sentEmails.sentAt, since), emailProblemFilter))
          .groupBy(sentEmails.latestStatus),
      ]);

      return {
        cronErrors: cronErrors.map((e) => ({
          source: `Cron: ${e.jobName}`,
          message: e.errorMessage ?? "Ukendt fejl",
          count: Number(e.count),
          lastOccurrence: e.lastOccurrence,
        })),
        emailErrors: emailErrors.map((e) => ({
          source: `Email: ${e.status}`,
          message: `${e.status} emails`,
          count: Number(e.count),
          lastOccurrence: e.lastOccurrence,
        })),
      };
    }),

  // =========================================================================
  // New: Admin-only cron overview with silent-job detection
  // =========================================================================

  /**
   * Returns one row per *expected* cron job (from EXPECTED_INTERVAL_MINUTES).
   * Includes last-run time, 24-hour run/success/error counts, success rate,
   * avg duration, and a "isSilent" flag for jobs that haven't run within 2×
   * their expected interval. Shared by the cron page and the health tab on
   * the monitoring page (#1365).
   */
  getCronJobsOverview: adminProcedure.query(async ({ ctx }) => {
    // One bounded query: two index probes per job on (job_name, started_at)
    // inside the retention window (#1367), instead of three GROUP BYs where
    // two read every row ever logged. Polled every 30 s by the cron page.
    const now = new Date();
    const windowDays = getCronLogRetentionDays();
    const rows = await ctx.db.execute(
      cronOverviewQuery(
        EXPECTED_JOB_NAMES,
        now,
        cronLogCutoff(now, windowDays),
      ),
    );
    return toCronOverview(
      EXPECTED_JOB_NAMES,
      rows as unknown as CronOverviewDbRow[],
      windowDays,
    );
  }),
});
