// React Compiler settings for next.config.ts (#1360).
//
// REACT_COMPILER picks the mode at build time:
//   annotation (default) only components and hooks that start with "use memo"
//   infer                every component and hook the compiler can analyse
//   off                  compiler disabled, the build is as before #1360
// REACT_COMPILER_RUST=1 additionally tries Next.js' experimental Rust port
// (Turbopack only). docs/performance/2026-11-28-react-compiler.md has the
// measurements behind the default.

export type ReactCompilerMode = "off" | "annotation" | "infer";

export const DEFAULT_REACT_COMPILER_MODE: ReactCompilerMode = "annotation";

const MODES: readonly ReactCompilerMode[] = ["off", "annotation", "infer"];

export function parseReactCompilerMode(
  raw: string | undefined,
): ReactCompilerMode {
  const value = raw?.trim().toLowerCase();
  if (!value) return DEFAULT_REACT_COMPILER_MODE;
  if ((MODES as readonly string[]).includes(value)) {
    return value as ReactCompilerMode;
  }
  // A typo must not silently build with a different mode than intended.
  throw new Error(
    `REACT_COMPILER must be one of ${MODES.join(", ")} (got "${raw}")`,
  );
}

export interface ReactCompilerSettings {
  reactCompiler:
    | false
    | {
        compilationMode: "annotation" | "infer";
        panicThreshold: "none";
      };
  rust: boolean;
}

export function reactCompilerSettings(
  env: Record<string, string | undefined>,
): ReactCompilerSettings {
  const mode = parseReactCompilerMode(env.REACT_COMPILER);
  if (mode === "off") return { reactCompiler: false, rust: false };
  return {
    // "none": a component the compiler can't analyse is left exactly as
    // written instead of failing the build.
    reactCompiler: { compilationMode: mode, panicThreshold: "none" },
    rust: env.REACT_COMPILER_RUST === "1",
  };
}
