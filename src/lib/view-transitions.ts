// React <ViewTransition> helpers (#1360).
//
// A <ViewTransition> only animates updates React runs as a transition
// (startTransition, useDeferredValue, Suspense). Timer state (zustand) and
// tRPC data (TanStack Query) reach React through useSyncExternalStore, which
// always renders synchronously, so those views animate a deferred copy of the
// value instead. Browsers without the View Transitions API skip the animation,
// and globals.css turns every view transition off under
// prefers-reduced-motion: reduce.
import { addTransitionType, startTransition } from "react";

/** Transition types; globals.css maps them to the slide direction. */
export const CALENDAR_NEXT = "calendar-next";
export const CALENDAR_PREV = "calendar-prev";

/** View-transition classes defined in globals.css. */
export const VT_CALENDAR_SLIDE = {
  [CALENDAR_NEXT]: "tt-vt-slide-next",
  [CALENDAR_PREV]: "tt-vt-slide-prev",
  default: "none",
} as const;
export const VT_POP = "tt-vt-pop";
export const VT_MOVE = "tt-vt-move";

/** Which way the calendar moves when going from `from` to `to`. */
export function calendarNavigationType(
  from: Date,
  to: Date,
): typeof CALENDAR_NEXT | typeof CALENDAR_PREV | null {
  const diff = to.getTime() - from.getTime();
  if (diff > 0) return CALENDAR_NEXT;
  if (diff < 0) return CALENDAR_PREV;
  return null;
}

/** Runs `update` as a transition tagged with `type` (none when null). */
export function transitionWithType(type: string | null, update: () => void) {
  startTransition(() => {
    if (type) addTransitionType(type);
    update();
  });
}

/** Stable view-transition name for a kanban card (CSS ident characters only). */
export function kanbanCardTransitionName(taskId: string): string {
  return `tt-task-${taskId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}
