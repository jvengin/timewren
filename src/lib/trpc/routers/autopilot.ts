/**
 * Tidsseddel-autopilot og AI pr. organisation (#1355).
 *
 * - suggestDay: scorede forslag for en dag (kalender + valgfri aktivitet).
 * - recordDecision: accepteret / afvist / autoført, så forslaget ikke kommer
 *   igen. Selve posten oprettes af klienten via time.create, så klippekort,
 *   satser og låse følger præcis samme vej som en manuel post.
 * - org-AI: udbyder, model, egen nøgle og samtykke (kun org-admin).
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { tr } from "@/i18n/server-text";
import {
  getOrgAISettings,
  isAIAvailable,
  isSystemAIConfigured,
  isSystemOnly,
  testAIConfig,
  validateAIBaseUrl,
} from "@/lib/ai/client";
import {
  AI_PROVIDERS,
  type AIConfig,
  DEFAULT_MODELS,
  isAIProviderKind,
  systemAIConfig,
} from "@/lib/ai/provider";
import {
  autoApplyDay,
  isAutoApplyDate,
  recordSuggestionDecision,
} from "@/lib/autopilot/auto-apply";
import { suggestDay } from "@/lib/autopilot/suggest-day";
import {
  organizationAiSettings,
  timeEntries,
  timeSuggestionDecisions,
  users,
} from "@/lib/db/schema";
import { logOrgAudit } from "@/lib/org-audit";
import { isDateStr } from "@/lib/time/copenhagen";
import { encryptSecretOrNull } from "@/lib/utils/encryption";
import { rateLimiter, userRateLimitKey } from "@/lib/utils/rate-limiter";
import { badRequest, notFound } from "../errors";
import { getOrgRole } from "../middleware/org-role";
import {
  orgAdminProcedure,
  protectedProcedure,
  router,
  subscribedProcedure,
} from "../trpc";
import { timeRouter } from "./time";

const dateInput = z.string().refine(isDateStr, "YYYY-MM-DD");

const activityInput = z
  .array(
    z.object({
      source: z.enum(["browser", "desktop"]),
      label: z.string().trim().min(1).max(120),
      title: z.string().trim().max(200).optional(),
      start: z.coerce.date(),
      end: z.coerce.date(),
    }),
  )
  .max(500)
  .optional();

const thresholdInput = z.number().int().min(50).max(100).nullable();

/** Serverens AI, hvis den bruges af alle funktioner (self-host med Ollama) */
function serverModelForAll(): AIConfig | null {
  if (!isSystemOnly() && process.env.AI_SYSTEM_FOR_ALL !== "true") return null;
  return isSystemAIConfigured() ? systemAIConfig() : null;
}

export const autopilotRouter = router({
  suggestDay: protectedProcedure
    .input(
      z.object({
        date: dateInput,
        /** Forfin usikre forslag med AI (kræver org-samtykke) */
        useAI: z.boolean().default(false),
        activity: activityInput,
      }),
    )
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      if (input.useAI) {
        await rateLimiter.checkOrThrow(
          userRateLimitKey(userId, "autopilot.suggestDay"),
          "ai",
        );
      }
      const [result, user, aiAvailable] = await Promise.all([
        suggestDay(ctx.db, {
          userId,
          orgId: ctx.orgId ?? null,
          date: input.date,
          activity: input.activity,
          useAI: input.useAI,
        }),
        ctx.db.query.users.findFirst({
          where: eq(users.id, userId),
          columns: { timesheetAutopilotThreshold: true },
        }),
        isAIAvailable({ userId, orgId: ctx.orgId ?? null }),
      ]);
      return {
        ...result,
        threshold: user?.timesheetAutopilotThreshold ?? null,
        /** Kun i dag og i går føres sikre forslag uden klik */
        autoApplyAllowed: isAutoApplyDate(input.date),
        aiAvailable,
      };
    }),

  recordDecision: subscribedProcedure
    .input(
      z.object({
        sourceKey: z.string().min(3).max(200),
        decision: z.enum(["accepted", "dismissed", "auto_applied"]),
        timeEntryId: z.string().uuid().optional(),
        confidence: z.number().int().min(0).max(100).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      if (input.decision !== "dismissed" && !input.timeEntryId) {
        throw badRequest(await tr("serverErrors", "autopilot.entryRequired"));
      }
      if (input.timeEntryId) {
        const entry = await ctx.db.query.timeEntries.findFirst({
          where: and(
            eq(timeEntries.id, input.timeEntryId),
            eq(timeEntries.userId, userId),
          ),
          columns: { id: true },
        });
        if (!entry) {
          throw notFound(await tr("serverErrors", "autopilot.entryNotFound"));
        }
      }

      await recordSuggestionDecision(ctx.db, {
        userId,
        orgId: ctx.orgId ?? null,
        sourceKey: input.sourceKey,
        decision: input.decision,
        timeEntryId: input.timeEntryId,
        confidence: input.confidence,
      });
      return { ok: true };
    }),

  /**
   * Fører dagens sikre forslag (tærsklen fra indstillingerne). Listen
   * bygges på ny her, så overlap og allerede ført tid altid tjekkes mod
   * den aktuelle tilstand, også efter AI-forfining. Kun i dag og i går
   * (autoApplyDay afviser ældre datoer med `outOfRange`).
   */
  autoApply: subscribedProcedure
    .input(z.object({ date: dateInput, useAI: z.boolean().default(false) }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      if (input.useAI) {
        await rateLimiter.checkOrThrow(
          userRateLimitKey(userId, "autopilot.suggestDay"),
          "ai",
        );
      }
      const orgId = ctx.orgId ?? null;
      return autoApplyDay(
        ctx.db,
        { userId, orgId, date: input.date, useAI: input.useAI },
        // Posten skrives i kørslens transaktion (#1355)
        (entry, db) =>
          timeRouter
            .createCaller({
              session: ctx.session,
              db,
              headers: ctx.headers,
              orgOverride: orgId,
              memo: ctx.memo,
            })
            .create(entry),
      );
    }),

  /** Fortryd en afvisning, så forslaget vises igen */
  restoreDismissed: subscribedProcedure
    .input(z.object({ sourceKey: z.string().min(3).max(200) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .delete(timeSuggestionDecisions)
        .where(
          and(
            eq(timeSuggestionDecisions.userId, ctx.session.user.id),
            eq(timeSuggestionDecisions.sourceKey, input.sourceKey),
            eq(timeSuggestionDecisions.decision, "dismissed"),
          ),
        );
      return { ok: true };
    }),

  getSettings: protectedProcedure.query(async ({ ctx }) => {
    const user = await ctx.db.query.users.findFirst({
      where: eq(users.id, ctx.session.user.id),
      columns: { timesheetAutopilotThreshold: true },
    });
    return { threshold: user?.timesheetAutopilotThreshold ?? null };
  }),

  updateSettings: subscribedProcedure
    .input(z.object({ threshold: thresholdInput }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .update(users)
        .set({
          timesheetAutopilotThreshold: input.threshold,
          updatedAt: new Date(),
        })
        .where(eq(users.id, ctx.session.user.id));
      return { threshold: input.threshold };
    }),

  // ── AI pr. organisation ────────────────────────────────────────────────

  getOrgAISettings: protectedProcedure.query(async ({ ctx }) => {
    const orgId = ctx.orgId ?? null;
    const [settings, role] = await Promise.all([
      orgId ? getOrgAISettings(orgId) : Promise.resolve(null),
      orgId
        ? getOrgRole(ctx.db, ctx.session.user.id, orgId)
        : Promise.resolve(null),
    ]);
    return {
      orgId,
      canEdit: role === "owner" || role === "admin",
      dataConsent: settings?.dataConsent ?? false,
      provider: settings?.provider ?? null,
      model: settings?.model ?? null,
      baseUrl: settings?.baseUrl ?? null,
      hasApiKey: !!settings?.apiKey,
      providers: AI_PROVIDERS,
      defaultModels: DEFAULT_MODELS,
      privateUrlsAllowed: process.env.AI_ALLOW_PRIVATE_URLS === "true",
      /** Serverens model, når den gælder for alle (fx Ollama); ellers null */
      serverModel: serverModelForAll()?.model ?? null,
      systemOnly: isSystemOnly(),
    };
  }),

  updateOrgAISettings: orgAdminProcedure
    .input(
      z.object({
        dataConsent: z.boolean(),
        provider: z.enum(AI_PROVIDERS).nullable(),
        model: z.string().trim().max(100).nullable(),
        baseUrl: z.string().trim().url().max(500).nullable(),
        /**
         * undefined = behold, null = fjern, streng = ny nøgle. Skiftes
         * udbyder eller baseUrl, kan en gemt nøgle ikke beholdes.
         */
        apiKey: z.string().trim().max(500).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const orgId = ctx.orgId;
      if (!orgId) throw badRequest(await tr("serverErrors", "autopilot.noOrg"));
      if (input.baseUrl) {
        const urlError = await validateAIBaseUrl(input.baseUrl);
        if (urlError) throw badRequest(urlError);
      }
      if (input.provider === "openai-compatible" && !input.baseUrl) {
        throw badRequest(await tr("serverErrors", "autopilot.urlRequired"));
      }

      const now = new Date();
      const previous = await getOrgAISettings(orgId);
      // Den gemte nøgle hører til udbyderen og adressen, den blev indtastet
      // til. Skiftes en af dem, slettes den, og en ny skal med i samme kald:
      // ellers kunne en admin sende ejerens OpenAI-nøgle til sin egen server.
      const targetChanged =
        !!previous &&
        ((previous.provider ?? null) !== input.provider ||
          (previous.baseUrl ?? null) !== (input.baseUrl || null));
      // Ingen udbyder: nøglen har intet at høre til og ryddes, så
      // organisationen kan vende tilbage til medlemmernes egne nøgler.
      const apiKey =
        input.provider === null && targetChanged && input.apiKey === undefined
          ? null
          : input.apiKey;
      if (targetChanged && previous?.apiKey && apiKey === undefined) {
        throw badRequest(await tr("serverErrors", "autopilot.keyRequired"));
      }
      const values = {
        dataConsent: input.dataConsent,
        // Tidspunkt og person for samtykket følger seneste tilvalg
        ...(input.dataConsent && !previous?.dataConsent
          ? { dataConsentAt: now, dataConsentBy: ctx.session.user.id }
          : {}),
        ...(!input.dataConsent
          ? { dataConsentAt: null, dataConsentBy: null }
          : {}),
        provider: input.provider,
        model: input.model || null,
        baseUrl: input.baseUrl || null,
        ...(apiKey !== undefined
          ? { apiKey: encryptSecretOrNull(apiKey || null) }
          : {}),
        updatedAt: now,
      };
      await ctx.db
        .insert(organizationAiSettings)
        .values({ organizationId: orgId, ...values })
        .onConflictDoUpdate({
          target: organizationAiSettings.organizationId,
          set: values,
        });

      await logOrgAudit(
        ctx.db,
        orgId,
        ctx.session.user.id,
        "ai_settings_updated",
        {
          metadata: {
            dataConsent: input.dataConsent,
            provider: input.provider,
            model: input.model,
            // Aldrig selve nøglen; kun om den blev skiftet
            apiKeyChanged: apiKey !== undefined,
          },
        },
      );
      return { ok: true };
    }),

  testOrgAI: orgAdminProcedure.mutation(async ({ ctx }) => {
    const orgId = ctx.orgId;
    if (!orgId) throw badRequest(await tr("serverErrors", "autopilot.noOrg"));
    await rateLimiter.checkOrThrow(
      userRateLimitKey(ctx.session.user.id, "autopilot.testOrgAI"),
      "ai",
    );
    const settings = await getOrgAISettings(orgId);
    const provider = settings?.provider;
    // Uden egen model (eller med AI_SYSTEM_ONLY) testes serverens model,
    // når den gælder for alle, som i Ollama-opsætningen
    const server = serverModelForAll();
    let config: AIConfig;
    if (server && (isSystemOnly() || !isAIProviderKind(provider))) {
      config = server;
    } else if (isSystemOnly()) {
      // Som almindelige AI-kald: med AI_SYSTEM_ONLY og uden gyldig server-
      // model bruges ingen gemt cloududbyder, heller ikke i testen
      throw badRequest(await tr("serverErrors", "autopilot.noOrgModel"));
    } else if (settings && isAIProviderKind(provider)) {
      config = {
        provider,
        model: settings.model || DEFAULT_MODELS[provider],
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        source: "org",
      };
    } else {
      throw badRequest(await tr("serverErrors", "autopilot.noOrgModel"));
    }
    try {
      const result = await testAIConfig(config);
      return { success: true as const, ...result, message: null };
    } catch (error) {
      return {
        success: false as const,
        reply: "",
        model: config.model,
        latencyMs: 0,
        message: error instanceof Error ? error.message.slice(0, 300) : null,
      };
    }
  }),
});
