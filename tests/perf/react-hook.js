// Injected before React loads (#1360). A minimal stand-in for the React
// DevTools hook: React calls onCommitFiberRoot after every commit, also in
// production builds. For each commit it counts the components that rendered,
// the same way DevTools' profiler decides it: a fiber that was cloned for this
// commit and has the PerformedWork flag, or that mounted. Subtrees React
// reused untouched are skipped.
(() => {
  const PERFORMED_WORK = 1;
  // FunctionComponent, ClassComponent, ForwardRef, MemoComponent, SimpleMemoComponent
  const COMPOSITE = new Set([0, 1, 11, 14, 15]);
  const stats = { commits: 0, renders: 0, byName: {} };
  window.__ttReactStats = stats;
  window.__ttResetReactStats = () => {
    stats.commits = 0;
    stats.renders = 0;
    stats.byName = {};
  };

  function nameOf(fiber) {
    const type = fiber.elementType ?? fiber.type;
    if (!type) return "?";
    return (
      type.displayName ||
      type.name ||
      type.render?.displayName ||
      type.render?.name ||
      type.type?.displayName ||
      type.type?.name ||
      "Anonymous"
    );
  }

  function count(fiber) {
    if (!COMPOSITE.has(fiber.tag)) return;
    stats.renders++;
    const name = nameOf(fiber);
    stats.byName[name] = (stats.byName[name] ?? 0) + 1;
  }

  function mounted(fiber) {
    for (let f = fiber; f; f = f.sibling) {
      count(f);
      if (f.child) mounted(f.child);
    }
  }

  function walk(next, prev) {
    if (next === prev) return;
    if (next.flags & PERFORMED_WORK) count(next);
    const prevKids = new Set();
    for (let c = prev.child; c; c = c.sibling) prevKids.add(c);
    for (let c = next.child; c; c = c.sibling) {
      if (prevKids.has(c)) continue; // reused as is: nothing below rendered
      if (c.alternate) walk(c, c.alternate);
      else {
        count(c);
        if (c.child) mounted(c.child);
      }
    }
  }

  let nextId = 0;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    isDisabled: false,
    renderers: new Map(),
    inject(renderer) {
      nextId++;
      this.renderers.set(nextId, renderer);
      return nextId;
    },
    onCommitFiberRoot(_id, root) {
      stats.commits++;
      const current = root.current;
      if (current.alternate) walk(current, current.alternate);
      else if (current.child) mounted(current.child);
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  };

  // Interaction latency (INP proxy) and main-thread blocking (TBT proxy).
  const perf = { maxEvent: 0, blocking: 0 };
  window.__ttPerf = perf;
  window.__ttResetPerf = () => {
    perf.maxEvent = 0;
    perf.blocking = 0;
  };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.interactionId)
          perf.maxEvent = Math.max(perf.maxEvent, e.duration);
      }
    }).observe({ type: "event", durationThreshold: 16, buffered: false });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        perf.blocking += Math.max(0, e.duration - 50);
      }
    }).observe({ type: "longtask", buffered: false });
  } catch {}
})();
