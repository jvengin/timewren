import { describe, expect, it, vi } from "vitest";

// client.ts åbner en DB-forbindelse ved import; beslutningslogikken er ren
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/auth/active-org", () => ({ resolvePrimaryOrgId: vi.fn() }));

import { guardedAIFetch, isSystemOnly, pickAIConfig } from "./client";
import {
  type AIConfig,
  AIConsentRequiredError,
  AINotConfiguredError,
} from "./provider";

const system: AIConfig = {
  provider: "openai",
  model: "gpt-4o-mini",
  apiKey: "sk-server",
  baseUrl: null,
  source: "system",
};

const userKey = {
  aiProvider: "openai",
  aiApiKey: "sk-user",
  aiApiUrl: null,
  aiModel: null,
};

const consentOnly = {
  dataConsent: true,
  provider: null,
  model: null,
  baseUrl: null,
  apiKey: null,
};

describe("pickAIConfig: samtykke er porten", () => {
  it("org uden samtykke-række: ingen AI, heller ikke med egen nøgle", () => {
    expect(() =>
      pickAIConfig({
        orgId: "org1",
        org: null,
        user: userKey,
        allowSystem: true,
        system,
      }),
    ).toThrow(AIConsentRequiredError);
  });

  it("org med samtykke=false: ingen AI", () => {
    expect(() =>
      pickAIConfig({
        orgId: "org1",
        org: {
          ...consentOnly,
          dataConsent: false,
          provider: "openai",
          apiKey: "k",
        },
        user: null,
        allowSystem: true,
        system,
      }),
    ).toThrow(AIConsentRequiredError);
  });

  it("org-model vinder over brugerens nøgle", () => {
    const cfg = pickAIConfig({
      orgId: "org1",
      org: {
        ...consentOnly,
        provider: "openai-compatible",
        baseUrl: "http://ollama:11434/v1",
        model: "qwen3:4b",
      },
      user: userKey,
      allowSystem: false,
      system,
    });
    expect(cfg).toMatchObject({
      provider: "openai-compatible",
      model: "qwen3:4b",
      source: "org",
    });
  });

  it("samtykke uden org-model: brugerens egen nøgle", () => {
    const cfg = pickAIConfig({
      orgId: "org1",
      org: consentOnly,
      user: userKey,
      allowSystem: false,
      system,
    });
    expect(cfg).toMatchObject({ provider: "openai", source: "user" });
  });

  it("serverens AI kun når funktionen tillader det", () => {
    expect(() =>
      pickAIConfig({
        orgId: "org1",
        org: consentOnly,
        user: null,
        allowSystem: false,
        system,
      }),
    ).toThrow(AINotConfiguredError);
    expect(
      pickAIConfig({
        orgId: "org1",
        org: consentOnly,
        user: null,
        allowSystem: true,
        system,
      }).source,
    ).toBe("system");
  });

  it("bruger uden org: egen nøgle er nok (brugeren er selv dataansvarlig)", () => {
    expect(
      pickAIConfig({
        orgId: null,
        org: null,
        user: userKey,
        allowSystem: false,
        system: null,
      }).source,
    ).toBe("user");
  });

  it("'custom' (Ollama) uden nøgle er brugbar, 'openai' uden nøgle er ikke", () => {
    expect(
      pickAIConfig({
        orgId: null,
        org: null,
        user: {
          aiProvider: "custom",
          aiApiKey: null,
          aiApiUrl: "http://ollama:11434/v1",
          aiModel: "llama3.2",
        },
        allowSystem: false,
        system: null,
      }),
    ).toMatchObject({ provider: "openai-compatible", model: "llama3.2" });
    expect(() =>
      pickAIConfig({
        orgId: null,
        org: null,
        user: { ...userKey, aiApiKey: null },
        allowSystem: false,
        system: null,
      }),
    ).toThrow(AINotConfiguredError);
  });
});

describe("AI_SYSTEM_ONLY", () => {
  const orgModel = {
    dataConsent: true,
    provider: "openai",
    model: null,
    baseUrl: null,
    apiKey: "sk-org",
  };

  it("ignorerer gemte org- og brugernøgler og bruger kun serverens model", () => {
    expect(
      pickAIConfig({
        orgId: "org-1",
        org: orgModel,
        user: userKey,
        allowSystem: false,
        system,
        systemOnly: true,
      }).source,
    ).toBe("system");
  });

  it("uden servermodel: ingen AI, selv med gemte cloudnøgler", () => {
    expect(() =>
      pickAIConfig({
        orgId: "org-1",
        org: orgModel,
        user: userKey,
        allowSystem: true,
        system: null,
        systemOnly: true,
      }),
    ).toThrow(AINotConfiguredError);
  });

  it("samtykket gælder stadig", () => {
    expect(() =>
      pickAIConfig({
        orgId: "org-1",
        org: null,
        user: null,
        allowSystem: true,
        system,
        systemOnly: true,
      }),
    ).toThrow(AIConsentRequiredError);
  });

  it("isSystemOnly læser AI_SYSTEM_ONLY", () => {
    expect(isSystemOnly({ AI_SYSTEM_ONLY: "true" })).toBe(true);
    expect(isSystemOnly({})).toBe(false);
  });
});

describe("guardedAIFetch", () => {
  it("validerer hver request og afviser omdirigeringer", async () => {
    const validate = vi.fn(async () => null);
    const base = vi.fn(async () => new Response("ok"));
    const guarded = guardedAIFetch(validate, base as unknown as typeof fetch);
    await guarded("https://models.example/v1/chat/completions", {
      method: "POST",
    });
    expect(validate).toHaveBeenCalledWith(
      "https://models.example/v1/chat/completions",
      { rejectOnDnsFailure: true },
    );
    expect(base).toHaveBeenCalledWith(
      "https://models.example/v1/chat/completions",
      { method: "POST", redirect: "error" },
    );
  });

  it("sender intet, når adressen er blokeret", async () => {
    const base = vi.fn(async () => new Response("ok"));
    const guarded = guardedAIFetch(
      async () => "URL peger på en intern adresse",
      base as unknown as typeof fetch,
    );
    await expect(
      guarded(new URL("https://internal.example/v1"), {}),
    ).rejects.toThrow(/blocked/);
    expect(base).not.toHaveBeenCalled();
  });
});

describe("validateAIBaseUrl: fejl i brugerens sprog", () => {
  it("oversætter SSRF-fejlene, så EN-UI'et ikke viser dansk", async () => {
    const { validateAIBaseUrl } = await import("./client");
    const { runWithLocale } = await import("@/i18n/server-text");
    await expect(
      runWithLocale("en", () => validateAIBaseUrl("http://ai.example/v1")),
    ).resolves.toBe("The address must use HTTPS.");
    await expect(
      runWithLocale("en", () => validateAIBaseUrl("https://127.0.0.1/v1")),
    ).resolves.toBe(
      "The address points to an internal address and cannot be used.",
    );
    await expect(validateAIBaseUrl("http://ai.example/v1")).resolves.toBe(
      "Adressen skal bruge HTTPS.",
    );
  });
});
