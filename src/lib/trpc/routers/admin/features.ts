import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { tr } from "@/i18n/server-text";
import {
  adminCapabilities,
  adminInstanceInfo,
  adminInstanceOperations,
} from "@/lib/admin/capabilities";
import {
  UPDATE_CHECK_SETTING,
  updateCheckLocked,
} from "@/lib/admin/instance-operations";
import {
  adminSettings,
  changelogs,
  featureFlags,
  users,
} from "@/lib/db/schema";
import {
  canSendInstanceTestEmail,
  sendInstanceTestEmail,
} from "@/lib/email/instance-test";
import type { FeatureFlagKey } from "@/lib/feature-flags";
import { FEATURE_FLAG_KEYS, featureFlagDefault } from "@/lib/feature-flags";
import { rateLimiter } from "@/lib/utils/rate-limiter";
import { adminProcedure, router, supporterProcedure } from "../../trpc";
import { logAdminAction } from "./shared";

export const adminFeaturesRouter = router({
  // Instance features the panel adapts to (billing, marketing site). Booleans
  // only; used by the sidebar, the command palette and Cloud-only widgets.
  getCapabilities: supporterProcedure.query(() => adminCapabilities()),
  // Settings → Instance: version and which services are configured.
  getInstanceInfo: adminProcedure.query(() => adminInstanceInfo()),

  getInstanceOperations: adminProcedure.query(async ({ ctx }) => {
    const setting = await ctx.db.query.adminSettings.findFirst({
      where: eq(adminSettings.id, UPDATE_CHECK_SETTING),
      columns: { value: true },
    });
    return {
      ...(await adminInstanceOperations(setting?.value ?? null)),
      testMailAvailable: canSendInstanceTestEmail(ctx.session.user.email),
    };
  }),

  setInstanceUpdateCheck: adminProcedure
    .input(z.object({ enabled: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      if (updateCheckLocked()) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: await tr(
            "adminSettings",
            "instance.operations.updateLocked",
          ),
        });
      }
      const value = input.enabled ? "on" : "off";
      const updatedBy = ctx.session.user.id;
      const updatedAt = new Date();
      await ctx.db
        .insert(adminSettings)
        .values({ id: UPDATE_CHECK_SETTING, value, updatedBy, updatedAt })
        .onConflictDoUpdate({
          target: adminSettings.id,
          set: { value, updatedBy, updatedAt },
        });
      await logAdminAction(
        ctx.db,
        updatedBy,
        "set_update_check",
        null,
        { enabled: input.enabled },
        ctx.headers,
      );
      return { enabled: input.enabled };
    }),

  sendInstanceTestMail: adminProcedure.mutation(async ({ ctx }) => {
    const { id, email } = ctx.session.user;
    if (!canSendInstanceTestEmail(email)) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: await tr(
          "adminSettings",
          "instance.operations.mailUnavailable",
        ),
      });
    }
    const limit = await rateLimiter.check(
      `instanceTestMail:${id}`,
      "webhookTest",
    );
    if (!limit.allowed) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: await tr(
          "adminSettings",
          "instance.operations.mailRateLimited",
        ),
      });
    }
    const sent = await sendInstanceTestEmail(email, ctx.headers).catch(
      () => false,
    );
    if (!sent) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: await tr("adminSettings", "instance.operations.mailFailed"),
      });
    }
    // No address in the details: the mail only ever goes to this admin.
    await logAdminAction(
      ctx.db,
      id,
      "send_instance_test_mail",
      null,
      null,
      ctx.headers,
    );
    return { sent: true };
  }),

  // ============================================
  // Feature Flags
  // Supporters can view, Admins can toggle
  // ============================================

  getFeatureFlags: supporterProcedure.query(async ({ ctx }) => {
    await logAdminAction(
      ctx.db,
      ctx.session.user.id,
      "view_feature_flags",
      null,
      null,
      ctx.headers,
    );

    const flags = await ctx.db
      .select({
        key: featureFlags.key,
        enabled: featureFlags.enabled,
        description: featureFlags.description,
        updatedAt: featureFlags.updatedAt,
        updatedBy: featureFlags.updatedBy,
        updaterName: users.name,
      })
      .from(featureFlags)
      .leftJoin(users, eq(featureFlags.updatedBy, users.id));

    const rows = flags.map((f) => ({
      key: f.key,
      enabled: f.enabled,
      description: f.description,
      updatedAt: f.updatedAt as Date | null,
      updater: f.updatedBy ? { id: f.updatedBy, name: f.updaterName } : null,
    }));
    // Flag uden række vises med deres standard, så en administrator også kan
    // slå dem til på en ny installation.
    const existing = new Set(rows.map((r) => r.key));
    for (const key of FEATURE_FLAG_KEYS) {
      if (existing.has(key)) continue;
      rows.push({
        key,
        enabled: featureFlagDefault(key),
        description: null,
        updatedAt: null,
        updater: null,
      });
    }
    return rows;
  }),

  toggleFeatureFlag: adminProcedure
    .input(
      z.object({
        key: z
          .string()
          .refine(
            (k): k is FeatureFlagKey =>
              FEATURE_FLAG_KEYS.includes(k as FeatureFlagKey),
            "Ugyldig feature flag key",
          ),
        enabled: z.boolean(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await logAdminAction(
        ctx.db,
        ctx.session.user.id,
        "toggle_feature_flag",
        null,
        { key: input.key, enabled: input.enabled },
        ctx.headers,
      );

      await ctx.db
        .insert(featureFlags)
        .values({
          key: input.key,
          enabled: input.enabled,
          updatedAt: new Date(),
          updatedBy: ctx.session.user.id,
        })
        .onConflictDoUpdate({
          target: featureFlags.key,
          set: {
            enabled: input.enabled,
            updatedAt: new Date(),
            updatedBy: ctx.session.user.id,
          },
        });

      return {
        success: true,
        message: `Feature "${input.key}" er nu ${input.enabled ? "aktiveret" : "deaktiveret"}`,
      };
    }),

  // ============================================
  // Changelogs (What's New)
  // ============================================

  listChangelogs: supporterProcedure.query(async ({ ctx }) => {
    return ctx.db
      .select({
        id: changelogs.id,
        version: changelogs.version,
        title: changelogs.title,
        content: changelogs.content,
        publishedAt: changelogs.publishedAt,
        createdAt: changelogs.createdAt,
      })
      .from(changelogs)
      .orderBy(desc(changelogs.publishedAt));
  }),

  createChangelog: adminProcedure
    .input(
      z.object({
        version: z.string().min(1).max(20),
        title: z.string().min(1).max(255),
        content: z.string().min(1),
        publishedAt: z.date().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await logAdminAction(
        ctx.db,
        ctx.session.user.id,
        "create_changelog",
        null,
        { version: input.version, title: input.title },
        ctx.headers,
      );

      const [row] = await ctx.db
        .insert(changelogs)
        .values({
          version: input.version,
          title: input.title,
          content: input.content,
          publishedAt: input.publishedAt ?? new Date(),
        })
        .returning();

      return row;
    }),

  deleteChangelog: adminProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await logAdminAction(
        ctx.db,
        ctx.session.user.id,
        "delete_changelog",
        null,
        { id: input.id },
        ctx.headers,
      );

      await ctx.db.delete(changelogs).where(eq(changelogs.id, input.id));
      return { success: true };
    }),
});
