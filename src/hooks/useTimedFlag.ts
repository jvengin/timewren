import { useEffect, useRef, useState } from "react";

/**
 * A boolean that switches itself off `ms` after the last `start()`.
 * `start()` again restarts the window; `stop()` ends it at once.
 *
 * The kanban board uses it for card move animations (#1360): only the
 * update right after a keyboard move or "Skift status" animates, later
 * updates (a refetch, a colleague's new task) render directly again.
 */
export function useTimedFlag(ms: number) {
  const [on, setOn] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const stop = () => {
    clear();
    setOn(false);
  };
  const start = () => {
    clear();
    setOn(true);
    timer.current = setTimeout(stop, ms);
  };

  useEffect(() => clear, []);

  return [on, start, stop] as const;
}
