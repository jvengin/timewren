/**
 * Organisationens AI-nøgle (#1355): skiftes udbyder eller baseUrl, følger
 * den gemte nøgle ikke med. En admin må ikke kunne pege ejerens gemte
 * OpenAI-nøgle mod sin egen server ved at lade nøglefeltet stå tomt.
 */
import { TRPCError } from "@trpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

const getOrgAISettings = vi.fn();
vi.mock("@/lib/ai/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/client")>()),
  getOrgAISettings: (...args: unknown[]) => getOrgAISettings(...args),
  // Ingen DNS-opslag i testen
  validateAIBaseUrl: async () => null,
}));
vi.mock("@/lib/org-audit", () => ({ logOrgAudit: vi.fn(async () => {}) }));
vi.mock("@/lib/utils/encryption", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/utils/encryption")>()),
  encryptSecretOrNull: (v: string | null) => (v ? `enc:${v}` : null),
}));

import { autopilotRouter } from "@/lib/trpc/routers/autopilot";
import { router } from "@/lib/trpc/trpc";
import { BL_USER_ID, makeTimeDb } from "@/test/billed-entry-mocks";

const testRouter = router({ autopilot: autopilotRouter });

const OWNER_SETTINGS = {
  dataConsent: true,
  provider: "openai",
  model: "gpt-4o-mini",
  baseUrl: null,
  apiKey: "sk-owner-secret",
};

function setup() {
  const { db } = makeTimeDb([]);
  // Kalderen er admin (ikke ejer) i organisationen
  db.query.members.findFirst = async () => ({
    id: "bl-member",
    organizationId: "bl-org",
    userId: BL_USER_ID,
    role: "admin",
  });
  const saved: Record<string, unknown>[] = [];
  db.insert = vi.fn(() => ({
    values: (v: Record<string, unknown>) => ({
      onConflictDoUpdate: async ({ set }: { set: Record<string, unknown> }) => {
        saved.push({ ...v, set });
      },
    }),
  })) as never;
  const caller = testRouter.createCaller({
    session: { user: { id: BL_USER_ID, email: "bl@test.local" } },
    db,
    headers: null,
  } as never);
  return { caller, saved };
}

describe("autopilot.updateOrgAISettings: gemt nøgle og nyt mål", () => {
  beforeEach(() => {
    getOrgAISettings.mockReset();
    getOrgAISettings.mockResolvedValue(OWNER_SETTINGS);
  });

  it("afviser en ny baseUrl, når den gemte nøgle ellers ville følge med", async () => {
    const { caller, saved } = setup();
    const err = await caller.autopilot
      .updateOrgAISettings({
        dataConsent: true,
        provider: "openai-compatible",
        model: "gpt-4o-mini",
        baseUrl: "https://attacker.example/v1",
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe("BAD_REQUEST");
    expect(saved).toEqual([]);
  });

  it("afviser en ny udbyder uden ny nøgle", async () => {
    const { caller, saved } = setup();
    const err = await caller.autopilot
      .updateOrgAISettings({
        dataConsent: true,
        provider: "anthropic",
        model: null,
        baseUrl: null,
      })
      .catch((e: unknown) => e);
    expect((err as TRPCError).code).toBe("BAD_REQUEST");
    expect(saved).toEqual([]);
  });

  it("en ny adresse med ny nøgle erstatter den gemte", async () => {
    const { caller, saved } = setup();
    await caller.autopilot.updateOrgAISettings({
      dataConsent: true,
      provider: "openai-compatible",
      model: "llama3",
      baseUrl: "https://ai.example/v1",
      apiKey: "new-key",
    });
    expect(saved).toHaveLength(1);
    const set = saved[0].set as Record<string, unknown>;
    expect(set.baseUrl).toBe("https://ai.example/v1");
    // Den nye nøgle (krypteret), aldrig den gamle
    expect(set.apiKey).toBe("enc:new-key");
  });

  it("en ny adresse med null rydder den gemte nøgle", async () => {
    const { caller, saved } = setup();
    await caller.autopilot.updateOrgAISettings({
      dataConsent: true,
      provider: "openai-compatible",
      model: "llama3",
      baseUrl: "https://ai.example/v1",
      apiKey: null,
    });
    expect((saved[0].set as Record<string, unknown>).apiKey).toBeNull();
  });

  it("ingen udbyder rydder den gemte nøgle uden at kræve en ny", async () => {
    const { caller, saved } = setup();
    await caller.autopilot.updateOrgAISettings({
      dataConsent: true,
      provider: null,
      model: null,
      baseUrl: null,
    });
    expect(saved).toHaveLength(1);
    const set = saved[0].set as Record<string, unknown>;
    expect(set.provider).toBeNull();
    expect(set.apiKey).toBeNull();
  });

  it("uændret udbyder og adresse beholder nøglen (kun model og samtykke)", async () => {
    const { caller, saved } = setup();
    await caller.autopilot.updateOrgAISettings({
      dataConsent: false,
      provider: "openai",
      model: "gpt-4o",
      baseUrl: null,
    });
    expect(saved).toHaveLength(1);
    expect(saved[0].set).not.toHaveProperty("apiKey");
  });
});
