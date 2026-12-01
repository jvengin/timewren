import { describe, expect, it, vi } from "vitest";
import type { AIChatRequest, AIClient } from "@/lib/ai/provider";
import { refineWithAI } from "./ai-refine";
import type { DaySuggestion } from "./score";

function fakeAI(answer: unknown) {
  const complete = vi.fn(async (_req: AIChatRequest) => ({
    text: JSON.stringify(answer),
    model: "local-model",
    provider: "openai-compatible" as const,
    usage: { inputTokens: 1, outputTokens: 1 },
    latencyMs: 1,
  }));
  const ai: AIClient = {
    provider: "openai-compatible",
    model: "local-model",
    source: "org",
    complete,
  };
  return { ai, complete };
}

const base = {
  source: "calendar" as const,
  start: new Date("2026-11-27T09:00:00Z"),
  end: new Date("2026-11-27T10:00:00Z"),
  hours: 1,
  projectId: null,
  clientId: null,
};
const suggestions: DaySuggestion[] = [
  {
    ...base,
    key: "calendar:uuid-1",
    description: "Workshop med Hansen",
    confidence: 25,
    reason: { code: "noMatch" },
  },
  {
    ...base,
    key: "calendar:uuid-2",
    description: "Sikker",
    projectId: "uuid-p1",
    confidence: 90,
    reason: { code: "history" },
  },
];
const projects = [
  {
    id: "uuid-p1",
    name: "Ny hjemmeside",
    clientId: "uuid-c1",
    clientName: "Hansen Byg",
  },
];

describe("refineWithAI", () => {
  it("sender kun usikre titler og projektnavne under korte nøgler", async () => {
    const { ai, complete } = fakeAI({ suggestions: [] });
    await refineWithAI(ai, suggestions, projects);
    const req = complete.mock.calls[0][0];
    const prompt = req.messages[0].content;
    expect(prompt).toContain("p1: Ny hjemmeside (Hansen Byg)");
    expect(prompt).toContain("e1: Workshop med Hansen");
    expect(prompt).not.toContain("Sikker");
    expect(prompt).not.toContain("uuid-");
    expect(req.json).toBe(true);
  });

  it("AI-gæt dæmpes til højst 75 og ukendte nøgler ignoreres", async () => {
    const { ai } = fakeAI({
      suggestions: [
        { item: "e1", project: "p1", confidence: 1 },
        { item: "e9", project: "p1", confidence: 1 },
      ],
    });
    const res = await refineWithAI(ai, suggestions, projects);
    expect(res.refined).toBe(1);
    expect(res.suggestions[0]).toMatchObject({
      projectId: "uuid-p1",
      clientId: "uuid-c1",
      confidence: 75,
      reason: { code: "ai", params: { model: "local-model" } },
    });
    expect(res.suggestions[1].confidence).toBe(90);
  });

  it("kalder slet ikke AI, når intet er usikkert", async () => {
    const { ai, complete } = fakeAI({});
    const res = await refineWithAI(ai, [suggestions[1]], projects);
    expect(complete).not.toHaveBeenCalled();
    expect(res.refined).toBe(0);
  });
});
