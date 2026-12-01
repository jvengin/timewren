import { describe, expect, it } from "vitest";
import {
  DEFAULT_REACT_COMPILER_MODE,
  parseReactCompilerMode,
  reactCompilerSettings,
} from "./react-compiler-config";

describe("parseReactCompilerMode", () => {
  it("defaults to annotation mode when unset or blank", () => {
    expect(DEFAULT_REACT_COMPILER_MODE).toBe("annotation");
    expect(parseReactCompilerMode(undefined)).toBe("annotation");
    expect(parseReactCompilerMode("  ")).toBe("annotation");
  });

  it("accepts the three modes, case-insensitively", () => {
    expect(parseReactCompilerMode("off")).toBe("off");
    expect(parseReactCompilerMode("Infer")).toBe("infer");
    expect(parseReactCompilerMode(" ANNOTATION ")).toBe("annotation");
  });

  it("rejects a typo instead of silently building another mode", () => {
    expect(() => parseReactCompilerMode("infered")).toThrow(/REACT_COMPILER/);
    expect(() => parseReactCompilerMode("true")).toThrow(/got "true"/);
  });
});

describe("reactCompilerSettings", () => {
  it("turns the compiler and the Rust port off together", () => {
    expect(
      reactCompilerSettings({
        REACT_COMPILER: "off",
        REACT_COMPILER_RUST: "1",
      }),
    ).toEqual({ reactCompiler: false, rust: false });
  });

  it("never fails the build on a component it cannot compile", () => {
    expect(reactCompilerSettings({})).toEqual({
      reactCompiler: { compilationMode: "annotation", panicThreshold: "none" },
      rust: false,
    });
    expect(
      reactCompilerSettings({
        REACT_COMPILER: "infer",
        REACT_COMPILER_RUST: "1",
      }),
    ).toEqual({
      reactCompiler: { compilationMode: "infer", panicThreshold: "none" },
      rust: true,
    });
  });

  it("only enables the Rust port for the exact value 1", () => {
    expect(reactCompilerSettings({ REACT_COMPILER_RUST: "true" }).rust).toBe(
      false,
    );
  });
});
