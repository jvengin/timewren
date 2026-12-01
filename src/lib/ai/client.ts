/**
 * Opslag af AI-konfiguration for et kald (#1355): organisation → bruger →
 * server, med organisationens samtykke som port. Selve kaldet laves af
 * `createAIClient` i ./provider (udbyder-neutralt, AI SDK).
 *
 * Samtykke og destination slås op i databasen ved hvert kald. Der er med
 * vilje ingen proceslokal cache: et tilbagekaldt samtykke skal gælde straks
 * på alle instanser, og ét opslag på en primærnøgle er småt ved siden af
 * selve modelkaldet.
 */
import { eq } from "drizzle-orm";
import { tr } from "@/i18n/server-text";
import { resolvePrimaryOrgId } from "@/lib/auth/active-org";
import { db } from "@/lib/db";
import { organizationAiSettings, users } from "@/lib/db/schema";
import { isDemoMode } from "@/lib/demo/demo-mode";
import { decryptSecretOrNull } from "@/lib/utils/encryption";
import { pinnedFetch } from "@/lib/utils/pinned-fetch";
import {
  type AIClient,
  type AIConfig,
  AIConsentRequiredError,
  type AIContext,
  type AIContextInput,
  AINotConfiguredError,
  createAIClient,
  DEFAULT_MODELS,
  isAIClient,
  isAIProviderKind,
  normalizeUserProvider,
  systemAIConfig,
  toAIContext,
} from "./provider";

interface UserAISettings {
  aiProvider: string | null;
  aiApiKey: string | null;
  aiApiUrl: string | null;
  aiModel: string | null;
}

export interface OrgAISettings {
  dataConsent: boolean;
  provider: string | null;
  model: string | null;
  baseUrl: string | null;
  apiKey: string | null;
}

async function getUserAISettings(
  userId: string,
): Promise<UserAISettings | null> {
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: {
      aiProvider: true,
      aiApiKey: true,
      aiApiUrl: true,
      aiModel: true,
    },
  });
  return user
    ? {
        aiProvider: user.aiProvider,
        // Tåler klartekst-rækker fra før #690 indtil backfill har kørt.
        aiApiKey: decryptSecretOrNull(user.aiApiKey),
        aiApiUrl: user.aiApiUrl,
        aiModel: user.aiModel,
      }
    : null;
}

export async function getOrgAISettings(
  orgId: string,
): Promise<OrgAISettings | null> {
  const row = await db.query.organizationAiSettings.findFirst({
    where: eq(organizationAiSettings.organizationId, orgId),
  });
  return row
    ? {
        dataConsent: row.dataConsent,
        provider: row.provider,
        model: row.model,
        baseUrl: row.baseUrl,
        apiKey: decryptSecretOrNull(row.apiKey),
      }
    : null;
}

/**
 * AI_SYSTEM_ONLY=true: kun serverens egen model (fx Ollama). Gemte nøgler på
 * organisationer og brugere ignoreres, så intet kan nå en cloududbyder.
 */
export function isSystemOnly(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.AI_SYSTEM_ONLY === "true";
}

/**
 * Ren beslutningslogik (testbar uden DB): hvilken konfiguration gælder?
 * Kaster AIConsentRequiredError / AINotConfiguredError.
 */
export function pickAIConfig(input: {
  orgId: string | null;
  org: OrgAISettings | null;
  user: UserAISettings | null;
  allowSystem: boolean;
  system: AIConfig | null;
  systemOnly?: boolean;
}): AIConfig {
  const { orgId, org, user } = input;
  if (orgId && !org?.dataConsent) throw new AIConsentRequiredError();

  if (input.systemOnly) {
    if (input.system) return input.system;
    throw new AINotConfiguredError();
  }

  if (org && isAIProviderKind(org.provider)) {
    const provider = org.provider;
    const usable =
      provider === "openai-compatible" ? !!org.baseUrl : !!org.apiKey;
    if (usable) {
      return {
        provider,
        model: org.model || DEFAULT_MODELS[provider],
        apiKey: org.apiKey,
        baseUrl: org.baseUrl,
        source: "org",
      };
    }
  }

  const userProvider = normalizeUserProvider(user?.aiProvider, user?.aiApiUrl);
  if (user && userProvider) {
    const usable =
      userProvider === "openai-compatible"
        ? !!user.aiApiUrl && (!!user.aiApiKey || user.aiProvider === "custom")
        : !!user.aiApiKey;
    if (usable) {
      return {
        provider: userProvider,
        model: user.aiModel || DEFAULT_MODELS[userProvider],
        apiKey: user.aiApiKey,
        baseUrl: user.aiApiUrl,
        source: "user",
      };
    }
  }

  if (input.allowSystem && input.system) return input.system;
  throw new AINotConfiguredError();
}

function systemAllowed(ctx: AIContext): boolean {
  return ctx.allowSystem === true || process.env.AI_SYSTEM_FOR_ALL === "true";
}

async function resolveAIConfig(ctx: AIContext): Promise<AIConfig> {
  // Offentlig demo: ingen kald til betalte AI-API'er.
  if (isDemoMode()) throw new Error("Not available in the demo");
  const orgId =
    ctx.orgId !== undefined
      ? ctx.orgId
      : await resolvePrimaryOrgId({ db, userId: ctx.userId });
  const [org, user] = await Promise.all([
    orgId ? getOrgAISettings(orgId) : Promise.resolve(null),
    getUserAISettings(ctx.userId),
  ]);
  return pickAIConfig({
    orgId,
    org,
    user,
    allowSystem: systemAllowed(ctx),
    system: systemAIConfig(),
    systemOnly: isSystemOnly(),
  });
}

/**
 * Validerer en AI-URL, før den gemmes og før hvert kald. Som standard kun
 * offentlige HTTPS-adresser (SSRF-værn på den hostede app). Self-hostede
 * instanser sætter AI_ALLOW_PRIVATE_URLS=true for at pege på fx
 * http://ollama:11434/v1.
 */
export async function validateAIBaseUrl(
  url: string,
  options: { rejectOnDnsFailure?: boolean } = {},
): Promise<string | null> {
  if (process.env.AI_ALLOW_PRIVATE_URLS === "true") {
    let valid = false;
    try {
      const parsed = new URL(url);
      valid = parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      valid = false;
    }
    return valid ? null : tr("serverErrors", "ai.invalidUrl");
  }
  const { validateUrlForSSRF } = await import("@/lib/utils/ssrf-protection");
  const error = await validateUrlForSSRF(url, options);
  if (!error) return null;
  // SSRF-modulet deles med webhooks og svarer på dansk; her vises teksten
  // i brugerens sprog.
  if (error.includes("HTTPS")) return tr("serverErrors", "ai.httpsRequired");
  if (error.includes("intern adresse")) {
    return tr("serverErrors", "ai.privateUrl");
  }
  if (error.includes("resolves")) return tr("serverErrors", "ai.unresolvable");
  return tr("serverErrors", "ai.invalidUrl");
}

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * fetch til brugerdefinerede AI-adresser: hver request valideres mod SSRF-
 * reglerne (med DNS-opslag, fejler lukket), og omdirigeringer afvises, så en
 * offentlig adresse ikke kan sende kaldet videre til en intern tjeneste.
 * Selve forbindelsen går gennem `pinnedFetch`, der afviser interne adresser
 * ved forbindelsen, så et ændret DNS-svar efter tjekket ikke slipper igennem.
 */
export function guardedAIFetch(
  validate: (
    url: string,
    options: { rejectOnDnsFailure?: boolean },
  ) => Promise<string | null> = validateAIBaseUrl,
  baseFetch: typeof fetch = defaultAIFetch(),
): typeof fetch {
  return async (input, init) => {
    const error = await validate(requestUrl(input), {
      rejectOnDnsFailure: true,
    });
    if (error) throw new Error(`AI endpoint blocked: ${error}`);
    return baseFetch(input, { ...init, redirect: "error" });
  };
}

/**
 * Self-hostede instanser med AI_ALLOW_PRIVATE_URLS=true må nå interne
 * adresser (fx http://ollama:11434); ellers forbindes kun til offentlige.
 */
function defaultAIFetch(): typeof fetch {
  return process.env.AI_ALLOW_PRIVATE_URLS === "true" ? fetch : pinnedFetch;
}

/** Klient for en konfiguration; brugerdefinerede adresser går gennem værnet */
function clientFor(config: AIConfig): AIClient {
  const custom = config.source !== "system" && !!config.baseUrl;
  return createAIClient(config, custom ? { fetch: guardedAIFetch() } : {});
}

/**
 * AI-klienten for et kald. Kaster, hvis der mangler samtykke eller
 * konfiguration; brug `isAIAvailable` først, hvis funktionen har et
 * ikke-AI-alternativ.
 */
export async function getAIClient(input: AIContextInput): Promise<AIClient> {
  if (isAIClient(input)) return input;
  const ctx = toAIContext(input);
  if (!ctx) throw new AINotConfiguredError();
  return clientFor(await resolveAIConfig(ctx));
}

/** Kan AI bruges i denne kontekst (samtykke + konfiguration)? */
export async function isAIAvailable(input: AIContextInput): Promise<boolean> {
  if (isAIClient(input)) return !isDemoMode();
  const ctx = toAIContext(input);
  if (!ctx) return false;
  try {
    await resolveAIConfig(ctx);
    return true;
  } catch {
    return false;
  }
}

/**
 * Modellen, et kald i denne kontekst ville bruge (til logning, fx
 * aiProcessingLogs), eller null, hvis AI ikke er tilgængelig.
 */
export async function aiModelFor(
  input: AIContextInput,
): Promise<string | null> {
  if (isAIClient(input)) return input.model;
  const ctx = toAIContext(input);
  if (!ctx) return null;
  try {
    return (await resolveAIConfig(ctx)).model;
  } catch {
    return null;
  }
}

/** Et minimalt kald, der beviser at udbyder, nøgle og model virker */
export async function testAIConfig(
  config: AIConfig,
): Promise<{ reply: string; model: string; latencyMs: number }> {
  const result = await clientFor(config).complete({
    messages: [{ role: "user", content: "Say 'OK' if you can read this." }],
    maxTokens: 10,
  });
  return {
    reply: result.text.trim(),
    model: result.model,
    latencyMs: result.latencyMs,
  };
}

/** Har serveren selv en AI-model sat op (OPENAI_API_KEY eller AI_*)? */
export function isSystemAIConfigured(): boolean {
  if (isDemoMode()) return false;
  return systemAIConfig() !== null;
}

/**
 * Har brugeren selv (eller organisationen) en model og samtykke? Den fælles
 * server-AI tæller kun med AI_SYSTEM_FOR_ALL=true (self-host).
 */
export async function isAIEnabledForUser(userId: string): Promise<boolean> {
  return isAIAvailable({ userId });
}
