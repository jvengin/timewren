import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BASELINE,
  compareToBaseline,
  countFindings,
  ruleName,
} from "./lint-promises.mjs";

const diag = (filename: string, rule: string) => ({
  filename,
  code: `typescript(${rule})`,
});

describe("lint-promises", () => {
  it("shortens oxlint rule codes", () => {
    expect(ruleName("typescript(no-floating-promises)")).toBe(
      "no-floating-promises",
    );
    expect(ruleName("plain")).toBe("plain");
  });

  it("counts findings per file and rule, relative to the root", () => {
    const counts = countFindings(
      [
        diag("src/b.tsx", "no-floating-promises"),
        diag("/repo/src/a.ts", "no-misused-promises"),
        diag("src/b.tsx", "no-floating-promises"),
        diag("src/b.tsx", "no-misused-promises"),
      ],
      "/repo",
    );
    expect(counts).toEqual({
      "src/a.ts": { "no-misused-promises": 1 },
      "src/b.tsx": { "no-floating-promises": 2, "no-misused-promises": 1 },
    });
    expect(Object.keys(counts)).toEqual(["src/a.ts", "src/b.tsx"]);
  });

  it("fails on a new file, a new rule and a higher count, not on fewer", () => {
    const baseline = {
      "src/old.tsx": { "no-floating-promises": 3 },
      "src/fixed.tsx": { "no-floating-promises": 1 },
    };
    const current = {
      "src/old.tsx": { "no-floating-promises": 4, "no-misused-promises": 1 },
      "src/new.ts": { "no-floating-promises": 1 },
    };
    const { regressions, improvements } = compareToBaseline(current, baseline);
    expect(regressions).toEqual([
      { file: "src/new.ts", rule: "no-floating-promises", now: 1, allowed: 0 },
      { file: "src/old.tsx", rule: "no-floating-promises", now: 4, allowed: 3 },
      { file: "src/old.tsx", rule: "no-misused-promises", now: 1, allowed: 0 },
    ]);
    expect(improvements).toEqual([
      {
        file: "src/fixed.tsx",
        rule: "no-floating-promises",
        now: 0,
        allowed: 1,
      },
    ]);
  });

  it("passes when nothing changed", () => {
    const counts = { "src/a.ts": { "no-floating-promises": 2 } };
    expect(compareToBaseline(counts, counts)).toEqual({
      regressions: [],
      improvements: [],
    });
  });

  it("keeps server code out of the baseline", () => {
    const baseline: Record<string, unknown> = JSON.parse(
      readFileSync(BASELINE, "utf8"),
    );
    const server = Object.keys(baseline).filter((file) =>
      /^(src\/lib\/|src\/app\/api\/|src\/server\/|scripts\/)/.test(file),
    );
    expect(server).toEqual([]);
  });
});
