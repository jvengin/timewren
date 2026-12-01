import { TRPCError } from "@trpc/server";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Kontoens tilstand i testen: abonnement og om Public API-modulet er tændt.
const state = vi.hoisted(() => ({
  subscription: "active" as "active" | "expired",
  publicApiEnabled: true,
}));

const { findFirst, listPage, create } = vi.hoisted(() => ({
  findFirst: vi.fn(),
  listPage: vi.fn(async () => ({ clients: [{ id: "c1" }], total: 1 })),
  create: vi.fn(async () => ({ id: "c2" })),
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: { apiKeys: { findFirst } },
    update: vi.fn(() => ({
      set: vi.fn(() => ({ where: vi.fn(() => Promise.resolve()) })),
    })),
  },
}));
vi.mock("@/lib/trpc/routers/index", () => ({
  appRouter: {
    createCaller: vi.fn(() => ({ clients: { listPage, create } })),
  },
}));
vi.mock("@/lib/auth/request-brand", () => ({
  isUserOnOtherBrand: vi.fn(async () => false),
}));
vi.mock("@/lib/auth/active-org", () => ({
  resolveActiveOrgId: vi.fn(
    async ({ session }: { session: { activeOrganizationId?: string } }) =>
      session.activeOrganizationId ?? null,
  ),
}));
vi.mock("@/lib/trpc/routers/enterprise/middleware", () => ({
  resolveModules: vi.fn(async () => ({
    isEnabled: (key: string) =>
      key === "public_api" ? state.publicApiEnabled : true,
  })),
  makePermissiveModules: vi.fn(() => ({ isEnabled: () => true })),
}));
// resolvePlanTier er appens subscribedProcedure-regel; her styrer testen den.
const resolvePlanTier = vi.hoisted(() =>
  vi.fn(async () => {
    if (state.subscription === "expired") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Your subscription has expired. Please renew to continue.",
      });
    }
    return "solo";
  }),
);
vi.mock("@/lib/trpc/trpc", () => ({ resolvePlanTier }));
vi.mock("@/lib/utils/rate-limiter", () => ({
  getClientIp: () => "1.2.3.4",
  ipRateLimitKey: (ip: string) => `ip:${ip}`,
  userRateLimitKey: (id: string) => `user:${id}`,
  RATE_LIMIT_CONFIGS: {
    api: { maxRequests: 100 },
    apiAuth: { maxRequests: 5 },
  },
  rateLimiter: {
    check: vi.fn(async () => ({ allowed: true, remaining: 99, resetIn: 1000 })),
    reset: vi.fn(async () => {}),
  },
}));

import { GET, POST } from "@/app/api/v1/clients/route";
import { appRouter } from "@/lib/trpc/routers/index";
import { accessForMethod, checkApiAccountAccess } from "./account-gate";
import { verifyMcpToken } from "./mcp-auth";

function req(method: string) {
  return new NextRequest("http://localhost/api/v1/clients", {
    method,
    headers: { authorization: "Bearer tk_live_abc" },
    ...(method === "GET" ? {} : { body: JSON.stringify({ name: "Ny" }) }),
  });
}

describe("API: abonnement og Public API-modul", () => {
  beforeEach(() => {
    state.subscription = "active";
    state.publicApiEnabled = true;
    findFirst.mockResolvedValue({
      id: "key-1",
      userId: "u1",
      organizationId: "org-1",
      scopes: ["*"],
      isRevoked: false,
      expiresAt: null,
      lastUsedAt: new Date(),
      lastUsedIp: "1.2.3.4",
    });
    listPage.mockClear();
    create.mockClear();
  });

  it("udløbet konto kan læse (GET 200)", async () => {
    state.subscription = "expired";
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    expect(listPage).toHaveBeenCalledOnce();
  });

  it("udløbet konto får 402 SUBSCRIPTION_REQUIRED på POST, og intet skrives", async () => {
    state.subscription = "expired";
    const res = await POST(req("POST"));
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.error.code).toBe("SUBSCRIPTION_REQUIRED");
    expect(body.error.message).toContain("expired");
    expect(res.headers.get("X-RateLimit-Limit")).toBe("100");
    expect(create).not.toHaveBeenCalled();
  });

  it("aktiv konto kan skrive (POST 201)", async () => {
    const res = await POST(req("POST"));
    expect(res.status).toBe(201);
    expect(create).toHaveBeenCalledOnce();
  });

  it("slået Public API-modul fra giver 403 MODULE_DISABLED, også på GET", async () => {
    state.publicApiEnabled = false;
    const res = await GET(req("GET"));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe("MODULE_DISABLED");
    expect(listPage).not.toHaveBeenCalled();
  });

  it("modulet tjekkes før abonnementet (403 frem for 402)", async () => {
    state.publicApiEnabled = false;
    state.subscription = "expired";
    const res = await POST(req("POST"));
    expect(res.status).toBe(403);
  });

  it("andre fejl end FORBIDDEN fra abonnementsopslaget kastes videre", async () => {
    resolvePlanTier.mockRejectedValueOnce(new Error("db nede"));
    await expect(
      checkApiAccountAccess({
        userId: "u1",
        organizationId: "org-1",
        access: "write",
      }),
    ).rejects.toThrow("db nede");
  });
});

describe("accessForMethod", () => {
  it("kun GET, HEAD og OPTIONS er læsninger", () => {
    for (const m of ["GET", "HEAD", "OPTIONS", "get"]) {
      expect(accessForMethod(m)).toBe("read");
    }
    for (const m of ["POST", "PUT", "PATCH", "DELETE", "", undefined]) {
      expect(accessForMethod(m)).toBe("write");
    }
  });
});

describe("MCP med API-nøgle", () => {
  beforeEach(() => {
    state.subscription = "active";
    state.publicApiEnabled = true;
  });

  const verify = () => verifyMcpToken(new Request("http://x"), "tk_live_abc");

  it("aktiv konto: ingen afvisning", async () => {
    const info = await verify();
    expect(info?.extra).not.toHaveProperty("accessDenied");
    expect(info?.extra).not.toHaveProperty("writeDenied");
  });

  it("udløbet konto: skrivninger afvises, læsning ikke", async () => {
    state.subscription = "expired";
    const info = await verify();
    expect(info?.extra?.writeDenied).toEqual(
      expect.stringContaining("expired"),
    );
    expect(info?.extra).not.toHaveProperty("accessDenied");
  });

  it("modul slået fra: hele MCP-kaldet afvises", async () => {
    state.publicApiEnabled = false;
    const info = await verify();
    expect(info?.extra?.accessDenied).toEqual(expect.any(String));
  });

  it("fejler abonnementsopslaget, lukkes kun skrivningerne", async () => {
    resolvePlanTier.mockRejectedValueOnce(new Error("db nede"));
    const info = await verify();
    expect(info?.extra?.writeDenied).toEqual(expect.any(String));
    expect(info?.extra).not.toHaveProperty("accessDenied");
  });
});

describe("REST: gate og tRPC-caller deler requestens memo", () => {
  beforeEach(() => {
    state.subscription = "active";
    state.publicApiEnabled = true;
  });

  it("org, moduler og plan ligger klar til calleren under samme nøgler", async () => {
    const createCaller = vi.mocked(appRouter.createCaller);
    createCaller.mockClear();
    await POST(req("POST"));
    const memo = (
      createCaller.mock.calls[0]?.[0] as { memo?: Map<string, unknown> }
    )?.memo;
    expect(memo).toBeInstanceOf(Map);
    // Samme nøgler som isAuthed og hasActiveSubscription i trpc.ts
    expect([...(memo?.keys() ?? [])].sort()).toEqual([
      "modules:org-1",
      "org:u1",
      "planTier:u1:org-1",
    ]);
  });
});
