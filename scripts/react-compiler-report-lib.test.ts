import { describe, expect, it } from "vitest";
import {
  shortReason,
  summariseCompilerEvents,
} from "./react-compiler-report-lib.mjs";

const loc = (line: number) => ({ start: { line } });

describe("summariseCompilerEvents", () => {
  it("counts compiled functions and one skip per failing function", () => {
    const summary = summariseCompilerEvents([
      { file: "a.tsx", event: { kind: "CompileSuccess", fnLoc: loc(1) } },
      { file: "a.tsx", event: { kind: "CompileSuccess", fnLoc: loc(9) } },
      {
        file: "b.tsx",
        event: {
          kind: "CompileError",
          fnLoc: loc(4),
          detail: { reason: "Cannot access refs during render\nmore" },
        },
      },
      // Second error for the same function: still one skip.
      {
        file: "b.tsx",
        event: {
          kind: "CompileError",
          fnLoc: loc(4),
          detail: { options: { reason: "This value cannot be modified" } },
        },
      },
      {
        file: "c.tsx",
        event: {
          kind: "CompileError",
          fnLoc: loc(2),
          detail: { reason: "Cannot access refs during render" },
        },
      },
      { file: "c.tsx", event: { kind: "CompileSkip", fnLoc: loc(7) } },
    ]);
    expect(summary.compiled).toBe(2);
    expect(summary.skipped).toBe(2);
    expect(summary.filesWithSkips).toEqual(["b.tsx", "c.tsx"]);
    expect(summary.reasons).toEqual([["Cannot access refs during render", 2]]);
    expect(summary.skips[0]).toEqual({
      file: "b.tsx",
      line: 4,
      reason: "Cannot access refs during render",
    });
  });

  it("reports a Babel crash as a skip with its message", () => {
    const summary = summariseCompilerEvents([
      { file: "d.tsx", event: { kind: "PipelineError", data: "Boom\nstack" } },
    ]);
    expect(summary.skips).toEqual([
      { file: "d.tsx", line: null, reason: "Boom" },
    ]);
  });

  it("returns empty counts for no events", () => {
    expect(summariseCompilerEvents([])).toMatchObject({
      compiled: 0,
      skipped: 0,
      reasons: [],
    });
  });
});

describe("shortReason", () => {
  it("falls back when the detail has no reason", () => {
    expect(shortReason({})).toBe("Unknown reason");
    expect(shortReason(undefined)).toBe("Unknown reason");
  });
});
