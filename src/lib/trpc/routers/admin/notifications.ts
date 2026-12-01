import { TRPCError } from "@trpc/server";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { tr } from "@/i18n/server-text";
import { adminSettings } from "@/lib/db/schema";
import { testAdminDiscordWebhook } from "@/lib/notifications/admin";
import {
  discordWebhookStatus,
  isDiscordWebhookUrl,
} from "@/lib/notifications/discord-webhook-url";
import { adminProcedure, router } from "../../trpc";
import { logAdminAction } from "./shared";

const NOTIFICATION_KEYS = [
  "notification_email",
  "discord_webhook_url",
  "notify_signup",
  "notify_subscription_started",
  "notify_payment_failed",
  "notify_subscription_cancelled",
  "notify_trial_ending",
  "notify_user_flagged",
] as const;

async function invalidDiscordUrl(): Promise<TRPCError> {
  return new TRPCError({
    code: "BAD_REQUEST",
    message: await tr("serverErrors", "notifications.invalidDiscordUrl"),
  });
}

export const adminNotificationsRouter = router({
  /**
   * The Discord webhook URL carries a token and is never returned (#1378):
   * the page gets `discordWebhook.configured` and a masked value instead.
   */
  getNotificationSettings: adminProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db.query.adminSettings.findMany({
      where: inArray(adminSettings.id, [...NOTIFICATION_KEYS]),
    });

    const settings: Record<string, string> = {};
    let storedWebhook: string | null = null;
    for (const row of rows) {
      if (row.id === "discord_webhook_url") {
        storedWebhook = row.value;
        continue;
      }
      settings[row.id] = row.value;
    }

    return {
      settings,
      discordWebhook: discordWebhookStatus(
        storedWebhook,
        process.env.ADMIN_DISCORD_WEBHOOK_URL,
      ),
    };
  }),

  /**
   * Keys that are left out stay unchanged, so the page only sends
   * `discord_webhook_url` when the admin types a new one ("" removes it).
   */
  updateNotificationSettings: adminProcedure
    .input(
      z.object({
        settings: z.partialRecord(z.enum(NOTIFICATION_KEYS), z.string()),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const webhook = input.settings.discord_webhook_url;
      if (webhook !== undefined) {
        const trimmed = webhook.trim();
        if (trimmed !== "" && !isDiscordWebhookUrl(trimmed)) {
          throw await invalidDiscordUrl();
        }
        input.settings.discord_webhook_url = trimmed;
      }

      await logAdminAction(
        ctx.db,
        ctx.session.user.id,
        "update_notification_settings",
        null,
        { keys: Object.keys(input.settings) },
        ctx.headers,
      );

      for (const [key, value] of Object.entries(input.settings)) {
        if (value === undefined) continue;
        await ctx.db
          .insert(adminSettings)
          .values({
            id: key,
            value,
            updatedAt: new Date(),
            updatedBy: ctx.session.user.id,
          })
          .onConflictDoUpdate({
            target: adminSettings.id,
            set: {
              value,
              updatedAt: new Date(),
              updatedBy: ctx.session.user.id,
            },
          });
      }

      return { success: true };
    }),

  /**
   * Tests a newly typed URL, or the stored one when none is given. Only
   * Discord webhook URLs are fetched, never an arbitrary host (#1378).
   */
  testDiscordWebhook: adminProcedure
    .input(
      z.object({
        webhookUrl: z.string().trim().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      let webhookUrl = input.webhookUrl || undefined;

      if (!webhookUrl) {
        const setting = await ctx.db.query.adminSettings.findFirst({
          where: eq(adminSettings.id, "discord_webhook_url"),
        });
        webhookUrl = setting?.value || process.env.ADMIN_DISCORD_WEBHOOK_URL;
      }

      if (!webhookUrl) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Ingen Discord webhook URL konfigureret",
        });
      }

      if (!isDiscordWebhookUrl(webhookUrl)) {
        throw await invalidDiscordUrl();
      }

      const success = await testAdminDiscordWebhook(webhookUrl);

      if (!success) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Discord webhook test fejlede. Tjek URL'en.",
        });
      }

      return { success: true };
    }),
});
