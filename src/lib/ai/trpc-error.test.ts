import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/auth/active-org", () => ({ resolvePrimaryOrgId: vi.fn() }));

import { runWithLocale } from "@/i18n/server-text";
import { aiModelFor } from "./client";
import { AIConsentRequiredError, AINotConfiguredError } from "./provider";
import { aiErrorToTrpc } from "./trpc-error";

describe("aiErrorToTrpc", () => {
  it("oversætter manglende samtykke til brugerens sprog", async () => {
    const en = await runWithLocale("en", () =>
      aiErrorToTrpc(new AIConsentRequiredError()),
    );
    expect(en?.code).toBe("BAD_REQUEST");
    expect(en?.message).toMatch(/has not allowed AI/);
    const da = await runWithLocale("da", () =>
      aiErrorToTrpc(new AINotConfiguredError()),
    );
    expect(da?.message).toMatch(/Konfigurer din egen API-nøgle/);
  });

  it("andre fejl røres ikke", async () => {
    expect(await aiErrorToTrpc(new Error("x"))).toBeNull();
    expect(await aiErrorToTrpc("x")).toBeNull();
  });
});

describe("aiModelFor", () => {
  it("giver klientens model, og null uden kontekst", async () => {
    const client = {
      provider: "mistral" as const,
      model: "mistral-small-latest",
      source: "org" as const,
      complete: vi.fn(),
    };
    expect(await aiModelFor(client)).toBe("mistral-small-latest");
    expect(await aiModelFor(null)).toBeNull();
  });
});
