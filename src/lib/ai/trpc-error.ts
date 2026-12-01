import { TRPCError } from "@trpc/server";
import { tr } from "@/i18n/server-text";

/**
 * AI-fejl, der skal vises for brugeren, på brugerens sprog (#1355).
 * Matcher på navn som IntegrationAuthError i trpc.ts: med Turbopack kan
 * klassen findes i flere server-chunks, så instanceof kan fejle.
 */
const AI_ERROR_KEYS: Record<string, string> = {
  AIConsentRequiredError: "ai.consentRequired",
  AINotConfiguredError: "ai.notConfigured",
};

/** En oversat BAD_REQUEST for en kendt AI-fejl, ellers null */
export async function aiErrorToTrpc(cause: unknown): Promise<TRPCError | null> {
  if (!(cause instanceof Error)) return null;
  const key = AI_ERROR_KEYS[cause.name];
  if (!key) return null;
  return new TRPCError({
    code: "BAD_REQUEST",
    message: await tr("serverErrors", key),
    cause,
  });
}
