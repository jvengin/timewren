/**
 * AI-spike (#1355): måler de portede AI-funktioner på tværs af modeller.
 *
 *   npx tsx scripts/ai-spike/bench.ts
 *
 * Modeller vælges med SPIKE_MODELS (kommasepareret label-liste, se MODELS
 * nedenfor). En model uden sin nøgle i miljøet springes over og står som
 * "ikke målt" i resultatet. Resultatet skrives som JSON til
 * docs/research/data/ og som en markdown-tabel på stdout.
 *
 * Måler pr. model: nøjagtighed, latenstid (p50/p95), tokens pr. kald og pris
 * pr. 1.000 kald. For lokale modeller måles desuden den gamle openai-klient
 * mod AI SDK på samme model (portens paritet).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { categorizeTask } from "@/lib/ai/categorizer";
import {
  type AIChatResult,
  type AIClient,
  type AIConfig,
  type AIProviderKind,
  createAIClient,
} from "@/lib/ai/provider";
import { parseTimeEntryWithAI } from "@/lib/ai/time-entry-parser";
import { refineWithAI } from "@/lib/autopilot/ai-refine";
import { autoApplicable, buildDaySuggestions } from "@/lib/autopilot/score";
import {
  buildCategorizerFixtures,
  buildFixtureDays,
  buildParserFixtures,
} from "./fixtures";

interface ModelSpec {
  label: string;
  provider: AIProviderKind;
  model: string;
  baseUrl?: string;
  keyEnv?: string;
  /** USD pr. 1M tokens (input, output); 0 for lokal */
  price: [number, number];
}

// Priser pr. 28/11-2026 fra udbydernes prissider (se rapporten for kilder).
const MODELS: ModelSpec[] = [
  {
    label: "gpt-4o-mini",
    provider: "openai",
    model: "gpt-4o-mini",
    keyEnv: "OPENAI_API_KEY",
    price: [0.15, 0.6],
  },
  {
    label: "gpt-5-mini",
    provider: "openai",
    model: process.env.SPIKE_OPENAI_SMALL || "gpt-5-mini",
    keyEnv: "OPENAI_API_KEY",
    price: [0.25, 2.0],
  },
  {
    label: "mistral-small",
    provider: "mistral",
    model: process.env.SPIKE_MISTRAL_MODEL || "mistral-small-latest",
    keyEnv: "MISTRAL_API_KEY",
    price: [0.15, 0.6],
  },
  {
    label: "ollama",
    provider: "openai-compatible",
    model: process.env.SPIKE_OLLAMA_MODEL || "qwen2.5:3b",
    baseUrl: process.env.SPIKE_OLLAMA_URL || "http://127.0.0.1:11434/v1",
    price: [0, 0],
  },
];

interface CallLog {
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  error?: string;
}

function recording(inner: AIClient, log: CallLog[]): AIClient {
  return {
    ...inner,
    async complete(req) {
      const started = Date.now();
      try {
        const res: AIChatResult = await inner.complete(req);
        log.push({
          latencyMs: res.latencyMs,
          inputTokens: res.usage.inputTokens ?? 0,
          outputTokens: res.usage.outputTokens ?? 0,
        });
        return res;
      } catch (err) {
        log.push({
          latencyMs: Date.now() - started,
          inputTokens: 0,
          outputTokens: 0,
          error: err instanceof Error ? err.message.slice(0, 120) : "fejl",
        });
        throw err;
      }
    },
  };
}

function pct(n: number, d: number) {
  return d === 0 ? null : Math.round((1000 * n) / d) / 10;
}

function quantile(values: number[], q: number) {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

function summarize(log: CallLog[], price: [number, number]) {
  const ok = log.filter((l) => !l.error);
  const avgIn = ok.length
    ? ok.reduce((a, l) => a + l.inputTokens, 0) / ok.length
    : 0;
  const avgOut = ok.length
    ? ok.reduce((a, l) => a + l.outputTokens, 0) / ok.length
    : 0;
  return {
    calls: log.length,
    errors: log.length - ok.length,
    p50Ms: quantile(
      ok.map((l) => l.latencyMs),
      0.5,
    ),
    p95Ms: quantile(
      ok.map((l) => l.latencyMs),
      0.95,
    ),
    avgInputTokens: Math.round(avgIn),
    avgOutputTokens: Math.round(avgOut),
    usdPer1000Calls:
      Math.round(((avgIn * price[0] + avgOut * price[1]) / 1000) * 10000) /
      10000,
  };
}

async function benchParser(ai: AIClient, price: [number, number]) {
  const { clients, projects, cases } = buildParserFixtures();
  const log: CallLog[] = [];
  const client = recording(ai, log);
  let hoursOk = 0;
  let clientOk = 0;
  let bothOk = 0;
  for (const c of cases) {
    try {
      const { suggestion } = await parseTimeEntryWithAI({
        userId: "spike",
        text: c.text,
        today: "2026-11-27",
        clients,
        projects,
        getClient: async () => client,
      });
      const h =
        c.hours == null
          ? suggestion.hours == null
          : suggestion.hours != null &&
            Math.abs(suggestion.hours - c.hours) <= 0.02;
      const k = (suggestion.clientId ?? null) === c.client;
      if (h) hoursOk++;
      if (k) clientOk++;
      if (h && k) bothOk++;
    } catch {
      // tæller som forkert
    }
  }
  return {
    cases: cases.length,
    hoursAccuracy: pct(hoursOk, cases.length),
    clientAccuracy: pct(clientOk, cases.length),
    fullAccuracy: pct(bothOk, cases.length),
    ...summarize(log, price),
  };
}

async function benchCategorizer(ai: AIClient | null, price: [number, number]) {
  const { clients, projects } = buildParserFixtures();
  const cases = buildCategorizerFixtures();
  const log: CallLog[] = [];
  const client = ai ? recording(ai, log) : undefined;
  let ok = 0;
  for (const c of cases) {
    const res = await categorizeTask(
      { title: c.title, description: c.description },
      projects.map((p) => ({
        ...p,
        clientName: clients.find((k) => k.id === p.clientId)?.name,
      })),
      clients,
      client,
    );
    // Lav sikkerhed tæller som "intet forslag" (UI'et viser det ikke)
    const predicted =
      res.projectConfidence >= 0.5 ? res.suggestedProjectId : null;
    if (predicted === c.truthProjectId) ok++;
  }
  return {
    cases: cases.length,
    accuracy: pct(ok, cases.length),
    ...summarize(log, price),
  };
}

async function benchAutopilot(ai: AIClient | null, price: [number, number]) {
  // SPIKE_DAYS="0-17" måler et udsnit (lokale modeller er langsomme på CPU)
  const [from, to] = (process.env.SPIKE_DAYS || "0-50").split("-").map(Number);
  const days = buildFixtureDays().slice(from, to);
  const log: CallLog[] = [];
  const client = ai ? recording(ai, log) : null;
  const byKind: Record<string, { n: number; ok: number }> = {};
  let n = 0;
  let ok = 0;
  let autoApplied = 0;
  let autoWrong = 0;
  for (const day of days) {
    let suggestions = buildDaySuggestions({
      events: day.events,
      projects: day.projects,
      clients: day.clients,
      rules: [],
      history: day.history,
      existing: [],
      decided: new Set(),
    });
    if (client) {
      try {
        suggestions = (await refineWithAI(client, suggestions, day.projects))
          .suggestions;
      } catch {
        // dagen beholder de deterministiske forslag
      }
    }
    const autoKeys = new Set(autoApplicable(suggestions, 80).map((x) => x.key));
    for (const ev of day.events) {
      const s = suggestions.find((x) => x.key === `calendar:${ev.id}`);
      const predicted = s?.projectId ?? null;
      const right = predicted === ev.truthProjectId;
      n++;
      if (right) ok++;
      byKind[ev.kind] ??= { n: 0, ok: 0 };
      byKind[ev.kind].n++;
      if (right) byKind[ev.kind].ok++;
      // Autoføring ved tærskel 80: samme udvælgelse som appen
      if (s && autoKeys.has(s.key)) {
        autoApplied++;
        if (!right) autoWrong++;
      }
    }
  }
  return {
    days: days.length,
    events: n,
    accuracy: pct(ok, n),
    accuracyByKind: Object.fromEntries(
      Object.entries(byKind).map(([k, v]) => [k, pct(v.ok, v.n)]),
    ),
    autoAppliedAt80: autoApplied,
    autoWrongAt80: autoWrong,
    ...summarize(log, price),
  };
}

async function main() {
  const wanted = (
    process.env.SPIKE_MODELS || MODELS.map((m) => m.label).join(",")
  )
    .split(",")
    .map((s) => s.trim());
  const results: Record<string, unknown> = {
    measuredAt: new Date().toISOString(),
    node: process.version,
    fixtures: {
      days: buildFixtureDays().length,
      parserCases: buildParserFixtures().cases.length,
      categorizerCases: buildCategorizerFixtures().length,
    },
  };

  results.baseline = {
    autopilot: await benchAutopilot(null, [0, 0]),
    categorizer: await benchCategorizer(null, [0, 0]),
  };
  console.log("baseline", JSON.stringify(results.baseline));

  const models: Record<string, unknown> = {};
  for (const spec of MODELS.filter((m) => wanted.includes(m.label))) {
    const apiKey = spec.keyEnv ? process.env[spec.keyEnv] : null;
    if (spec.keyEnv && !apiKey) {
      models[spec.label] = {
        measured: false,
        reason: `${spec.keyEnv} mangler`,
      };
      console.log(spec.label, "ikke målt:", `${spec.keyEnv} mangler`);
      continue;
    }
    const config: AIConfig = {
      provider: spec.provider,
      model: spec.model,
      apiKey: apiKey ?? null,
      baseUrl: spec.baseUrl ?? null,
      source: "system",
    };
    const ai = createAIClient(config, { engine: "ai-sdk" });
    const entry: Record<string, unknown> = {
      measured: true,
      model: spec.model,
      provider: spec.provider,
      engine: "ai-sdk",
    };
    // Opvarmning (lokale modeller indlæses ved første kald)
    try {
      await ai.complete({
        messages: [{ role: "user", content: "OK" }],
        maxTokens: 5,
      });
    } catch (err) {
      models[spec.label] = {
        measured: false,
        reason: err instanceof Error ? err.message.slice(0, 200) : "fejl",
      };
      console.log(spec.label, "fejlede ved opvarmning");
      continue;
    }
    const parts = (
      process.env.SPIKE_PARTS || "parser,categorizer,autopilot,legacy"
    ).split(",");
    if (parts.includes("parser"))
      entry.parser = await benchParser(ai, spec.price);
    console.log(spec.label, "parser", JSON.stringify(entry.parser));
    if (parts.includes("categorizer"))
      entry.categorizer = await benchCategorizer(ai, spec.price);
    console.log(spec.label, "categorizer", JSON.stringify(entry.categorizer));
    if (parts.includes("autopilot"))
      entry.autopilot = await benchAutopilot(ai, spec.price);
    console.log(spec.label, "autopilot", JSON.stringify(entry.autopilot));
    if (spec.provider !== "anthropic" && parts.includes("legacy")) {
      const legacy = createAIClient(config, { engine: "openai-legacy" });
      entry.parserLegacyEngine = await benchParser(legacy, spec.price);
      console.log(
        spec.label,
        "parser (openai-legacy)",
        JSON.stringify(entry.parserLegacyEngine),
      );
      // Kategorisering før/efter SDK-skiftet, samme prompts og fixtures
      entry.categorizerLegacyEngine = await benchCategorizer(
        legacy,
        spec.price,
      );
      console.log(
        spec.label,
        "categorizer (openai-legacy)",
        JSON.stringify(entry.categorizerLegacyEngine),
      );
    }
    models[spec.label] = entry;
  }
  results.models = models;

  const outDir = join(process.cwd(), "docs/research/data");
  mkdirSync(outDir, { recursive: true });
  const file = join(
    outDir,
    process.env.SPIKE_OUT ||
      `ai-spike-${new Date().toISOString().slice(0, 10)}.json`,
  );
  writeFileSync(file, `${JSON.stringify(results, null, 2)}\n`);
  console.log("skrev", file);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
