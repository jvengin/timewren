import { lt } from "drizzle-orm";
import { sweepExpiredImpersonations } from "@/lib/admin/impersonation-audit";
import { withCronLogging } from "@/lib/cron/log-cron-run";
import {
  cronLogCutoff,
  getCronLogRetentionDays,
} from "@/lib/cron/log-retention";
import { db } from "@/lib/db";
import {
  cronJobLogs,
  deviceAuthCodes,
  deviceIdempotencyKeys,
  stripeWebhookEvents,
  timerEvents,
  webhookEvents,
} from "@/lib/db/schema";
import { TIMER_EVENT_RETENTION_DAYS } from "@/lib/timer/events";
import { cleanupOldDeliveries } from "@/lib/webhooks/delivery";

/**
 * Cron job to clean up old webhook delivery logs
 * Keeps successful deliveries for 30 days, failed for 90 days
 * Also cleans up Stripe webhook event idempotency records older than 90 days
 * the timer event log (timer_events) older than 30 days, cron_job_logs
 * older than CRON_LOG_RETENTION_DAYS (default 90), and logs and removes
 * expired impersonation sessions.
 *
 * Schedule: Daily at 3 AM (configured externally)
 */
export const GET = withCronLogging("webhook-cleanup", async (_request) => {
  const now = new Date();
  console.warn(
    `[Webhook Cleanup] Starting cleanup job at ${now.toISOString()}`,
  );

  // En fejl logges og rapporteres én gang af withCronLogging.
  const deliveryResults = await cleanupOldDeliveries();

  // Clean up old webhook events (older than 90 days)
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 90);

  const deletedLegacy = await db
    .delete(stripeWebhookEvents)
    .where(lt(stripeWebhookEvents.createdAt, cutoff));
  const legacyEventsDeleted =
    (deletedLegacy as unknown as { rowCount?: number }).rowCount ?? 0;

  const deletedNew = await db
    .delete(webhookEvents)
    .where(lt(webhookEvents.createdAt, cutoff));
  const webhookEventsDeleted =
    (deletedNew as unknown as { rowCount?: number }).rowCount ?? 0;

  // Timerens hændelseslog (A6) er et fejlsøgningsspor, ikke historik:
  // 30 dage rækker til at undersøge en kundeklage.
  const timerCutoff = new Date();
  timerCutoff.setDate(timerCutoff.getDate() - TIMER_EVENT_RETENTION_DAYS);
  const deletedTimerEvents = await db
    .delete(timerEvents)
    .where(lt(timerEvents.createdAt, timerCutoff));
  const timerEventsDeleted =
    (deletedTimerEvents as unknown as { rowCount?: number; count?: number })
      .rowCount ??
    (deletedTimerEvents as unknown as { count?: number }).count ??
    0;

  // Engangskoder fra enheds-login gælder 5 minutter. Et døgn efter udløb
  // er de (brugte som ubrugte) kun døde rækker.
  const deviceCodeCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const deletedDeviceCodes = await db
    .delete(deviceAuthCodes)
    .where(lt(deviceAuthCodes.expiresAt, deviceCodeCutoff));
  const deviceCodesDeleted =
    (deletedDeviceCodes as unknown as { rowCount?: number }).rowCount ?? 0;

  // Idempotensnøgler gælder 24 timer; derefter er de døde rækker.
  const deletedIdempotencyKeys = await db
    .delete(deviceIdempotencyKeys)
    .where(lt(deviceIdempotencyKeys.createdAt, deviceCodeCutoff));
  const idempotencyKeysDeleted =
    (deletedIdempotencyKeys as unknown as { rowCount?: number }).rowCount ??
    (deletedIdempotencyKeys as unknown as { count?: number }).count ??
    0;

  // Impersonation sessions that expired without anyone touching them again:
  // delete them and write the expiry to the admin audit log (#1375).
  const impersonationsExpired = await sweepExpiredImpersonations(db, now);

  // Cron-loggen (#1367): CRON_LOG_RETENTION_DAYS (standard 90, mindst to
  // gange det længste forventede interval, så tavshedstjekket stadig ser
  // sidste kørsel). Admin-oversigten kigger ikke længere tilbage end dette.
  const cronLogRetentionDays = getCronLogRetentionDays();
  const deletedCronLogs = await db
    .delete(cronJobLogs)
    .where(lt(cronJobLogs.startedAt, cronLogCutoff(now, cronLogRetentionDays)));
  const cronLogsDeleted =
    (deletedCronLogs as unknown as { rowCount?: number }).rowCount ??
    (deletedCronLogs as unknown as { count?: number }).count ??
    0;

  const totalDeleted =
    cronLogsDeleted +
    legacyEventsDeleted +
    webhookEventsDeleted +
    timerEventsDeleted +
    deviceCodesDeleted +
    idempotencyKeysDeleted +
    impersonationsExpired;

  console.warn(
    `[Webhook Cleanup] Completed: deliveries cleaned. Legacy events: ${legacyEventsDeleted}, webhook events: ${webhookEventsDeleted}`,
  );

  return {
    itemsProcessed: totalDeleted,
    itemsSucceeded: totalDeleted,
    metadata: {
      ...deliveryResults,
      cronLogsDeleted,
      cronLogRetentionDays,
      legacyEventsDeleted,
      webhookEventsDeleted,
      timerEventsDeleted,
      deviceCodesDeleted,
      idempotencyKeysDeleted,
      impersonationsExpired,
    },
  };
});
