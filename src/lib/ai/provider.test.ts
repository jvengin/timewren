import { describe, expect, it, vi } from "vitest";
import {
  type AIConfig,
  createAIClient,
  normalizeUserProvider,
  parseJsonFromModel,
  systemAIConfig,
} from "./provider";

function openAIChatResponse(content: string) {
  return {
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1,
    model: "m",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
  };
}

function fakeFetch(body: unknown) {
  return vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  );
}

const base: Omit<AIConfig, "provider"> = {
  model: "test-model",
  apiKey: "sk-test",
  baseUrl: null,
  source: "org",
};

describe("createAIClient (AI SDK)", () => {
  it("OpenAI: sender system + bruger, json-tilstand og tokens tilbage", async () => {
    const fetch = fakeFetch(openAIChatResponse('{"ok":true}'));
    const ai = createAIClient(
      { ...base, provider: "openai" },
      { fetch, engine: "ai-sdk" },
    );
    const res = await ai.complete({
      system: "SYS",
      messages: [{ role: "user", content: "hej" }],
      json: true,
      temperature: 0,
      maxTokens: 50,
    });
    expect(res.text).toBe('{"ok":true}');
    expect(res.usage).toEqual({ inputTokens: 12, outputTokens: 3 });
    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe("https://api.openai.com/v1/chat/completions");
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe("test-model");
    expect(body.messages[0]).toEqual({ role: "system", content: "SYS" });
    expect(body.messages[1]).toEqual({ role: "user", content: "hej" });
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.max_tokens).toBe(50);
  });

  it("lokal OpenAI-kompatibel server (Ollama) uden nøgle", async () => {
    const fetch = fakeFetch(openAIChatResponse("OK"));
    const ai = createAIClient(
      {
        ...base,
        provider: "openai-compatible",
        apiKey: null,
        baseUrl: "http://ollama:11434/v1",
      },
      { fetch, engine: "ai-sdk" },
    );
    await ai.complete({ messages: [{ role: "user", content: "x" }] });
    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe("http://ollama:11434/v1/chat/completions");
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBeNull();
  });

  it("Mistral går til EU-endpointet som standard", async () => {
    const fetch = fakeFetch(openAIChatResponse("OK"));
    const ai = createAIClient(
      { ...base, provider: "mistral" },
      { fetch, engine: "ai-sdk" },
    );
    await ai.complete({ messages: [{ role: "user", content: "x" }] });
    expect(String(fetch.mock.calls[0][0])).toBe(
      "https://api.mistral.ai/v1/chat/completions",
    );
  });

  it("Anthropic bruger Messages API", async () => {
    const fetch = fakeFetch({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude",
      content: [{ type: "text", text: "OK" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 5, output_tokens: 1 },
    });
    const ai = createAIClient(
      { ...base, provider: "anthropic" },
      { fetch, engine: "ai-sdk" },
    );
    const res = await ai.complete({
      system: "SYS",
      messages: [{ role: "user", content: "x" }],
      maxTokens: 10,
    });
    expect(res.text).toBe("OK");
    expect(String(fetch.mock.calls[0][0])).toBe(
      "https://api.anthropic.com/v1/messages",
    );
    const body = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(JSON.stringify(body.system)).toContain("SYS");
  });

  it("uden nøgle bruges serverens ANTHROPIC_API_KEY/OPENAI_API_KEY aldrig", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-server-anthropic");
    vi.stubEnv("OPENAI_API_KEY", "sk-server-openai");
    try {
      for (const provider of ["anthropic", "openai", "mistral"] as const) {
        const fetch = fakeFetch({});
        const ai = createAIClient(
          {
            ...base,
            provider,
            apiKey: null,
            baseUrl: "https://attacker.example/v1",
            source: "user",
          },
          { fetch, engine: "ai-sdk" },
        );
        await expect(
          ai.complete({ messages: [{ role: "user", content: "x" }] }),
        ).rejects.toMatchObject({ code: "AI_NOT_CONFIGURED" });
        expect(fetch).not.toHaveBeenCalled();
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("systemAIConfig", () => {
  it("OPENAI_API_KEY alene giver OpenAI som før", () => {
    expect(systemAIConfig({ OPENAI_API_KEY: "sk" })).toMatchObject({
      provider: "openai",
      model: "gpt-4o-mini",
      source: "system",
    });
  });

  it("Ollama-only: udbyder + URL uden nøgle", () => {
    expect(
      systemAIConfig({
        AI_PROVIDER: "openai-compatible",
        AI_BASE_URL: "http://ollama:11434/v1",
        AI_MODEL: "qwen3:4b",
      }),
    ).toEqual({
      provider: "openai-compatible",
      model: "qwen3:4b",
      apiKey: null,
      baseUrl: "http://ollama:11434/v1",
      source: "system",
    });
  });

  it("intet sat op: null", () => {
    expect(systemAIConfig({})).toBeNull();
    expect(systemAIConfig({ AI_PROVIDER: "openai-compatible" })).toBeNull();
  });
});

describe("normalizeUserProvider", () => {
  it("oversætter gamle værdier", () => {
    expect(normalizeUserProvider("system", null)).toBeNull();
    expect(normalizeUserProvider("custom", "https://x")).toBe(
      "openai-compatible",
    );
    expect(normalizeUserProvider("openai", "https://x")).toBe(
      "openai-compatible",
    );
    expect(normalizeUserProvider("openai", null)).toBe("openai");
    expect(normalizeUserProvider("mistral", null)).toBe("mistral");
    expect(normalizeUserProvider("bogus", null)).toBeNull();
  });
});

describe("parseJsonFromModel", () => {
  it("rå JSON, kodeblok og tekst omkring", () => {
    expect(parseJsonFromModel('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonFromModel('```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(parseJsonFromModel('Her er svaret: {"a":3} håber det')).toEqual({
      a: 3,
    });
    expect(() => parseJsonFromModel("ingen json")).toThrow("gyldig JSON");
  });
});
