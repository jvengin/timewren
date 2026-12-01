// Pure part of scripts/react-compiler-report.mjs, kept apart so it can be
// unit-tested without running Babel (#1360).

/** First line of a compiler reason, without the trailing link and details. */
export function shortReason(detail) {
  const raw =
    detail?.reason ??
    detail?.options?.reason ??
    detail?.description ??
    (typeof detail === "string" ? detail : "Unknown reason");
  return String(raw).split("\n")[0].trim() || "Unknown reason";
}

function lineOf(event) {
  const loc =
    event.fnLoc ??
    event.detail?.loc ??
    event.detail?.options?.loc ??
    event.detail?.primaryLocation?.() ??
    null;
  return loc?.start?.line ?? null;
}

/**
 * Collapses logger events from babel-plugin-react-compiler into counts.
 * A function counts once as skipped even when the compiler reports several
 * errors for it.
 *
 * @param {{ file: string, event: { kind: string } & Record<string, unknown> }[]} events
 */
export function summariseCompilerEvents(events) {
  let compiled = 0;
  const skips = [];
  const seen = new Set();
  for (const { file, event } of events) {
    if (event.kind === "CompileSuccess") {
      compiled++;
      continue;
    }
    if (event.kind !== "CompileError" && event.kind !== "PipelineError") {
      continue;
    }
    const line = lineOf(event);
    const key = `${file}:${line ?? event.fnName ?? skips.length}`;
    if (seen.has(key)) continue;
    seen.add(key);
    skips.push({
      file,
      line,
      reason: shortReason(
        event.kind === "PipelineError" ? event.data : event.detail,
      ),
    });
  }
  const byReason = new Map();
  for (const { reason } of skips) {
    byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
  }
  const reasons = [...byReason.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  const filesWithSkips = [...new Set(skips.map((s) => s.file))].sort();
  return { compiled, skipped: skips.length, skips, reasons, filesWithSkips };
}
