import { beforeEach, describe, expect, it, vi } from "vitest";

const clientRows = [
  { id: "c-a", email: "x@a.example", company: "A", organizationId: "org-a" },
  { id: "c-b", email: "x@b.example", company: "B", organizationId: "org-b" },
];

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      clients: {
        findFirst: vi.fn(async () => undefined),
        findMany: vi.fn(async () => clientRows),
      },
    },
  },
}));

const isAIAvailable = vi.fn(async (_ctx: unknown) => true);
const complete = vi.fn();
const getAIClient = vi.fn(async (_ctx: unknown) => ({ complete }));
vi.mock("@/lib/ai/client", () => ({
  isAIAvailable: (ctx: unknown) => isAIAvailable(ctx),
  getAIClient: (ctx: unknown) => getAIClient(ctx),
}));

const { matchCustomer } = await import("./customer-matcher");

describe("matchCustomer med organisation (#1355)", () => {
  beforeEach(() => {
    complete.mockReset();
    isAIAvailable.mockClear();
    getAIClient.mockClear();
  });

  it("spørger AI under mailens organisation med kun dens kunder", async () => {
    complete.mockResolvedValue({
      text: JSON.stringify({ clientId: "c-a", confidence: 0.8 }),
    });
    const result = await matchCustomer("someone@unknown.example", {
      userId: "u",
      orgId: "org-a",
    });
    expect(isAIAvailable).toHaveBeenCalledWith({ userId: "u", orgId: "org-a" });
    expect(getAIClient).toHaveBeenCalledWith({ userId: "u", orgId: "org-a" });
    const prompt = complete.mock.calls[0][0].messages[0].content as string;
    expect(prompt).toContain("c-a");
    expect(prompt).not.toContain("c-b");
    expect(prompt).not.toContain("b.example");
    expect(result.clientId).toBe("c-a");
  });

  it("afviser et AI-svar med en kunde uden for listen", async () => {
    complete.mockResolvedValue({
      text: JSON.stringify({ clientId: "c-b", confidence: 0.9 }),
    });
    const result = await matchCustomer("someone@unknown.example", {
      userId: "u",
      orgId: "org-a",
    });
    expect(result).toMatchObject({ clientId: null, matchReason: "no_match" });
  });

  it("uden kunder i organisationen kaldes AI slet ikke", async () => {
    const result = await matchCustomer("someone@unknown.example", {
      userId: "u",
      orgId: "org-c",
    });
    expect(complete).not.toHaveBeenCalled();
    expect(result.clientId).toBeNull();
  });
});
