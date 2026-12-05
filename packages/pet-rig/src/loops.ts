import { useSyncExternalStore } from "react";

/**
 * App-wide pause for every pet animation loop, e.g. while the window is
 * hidden. Hidden desktop windows keep firing requestAnimationFrame, so
 * without this each one would animate pets nobody can see.
 */
let paused = false;
const listeners = new Set<() => void>();

export function setLoopsPaused(next: boolean): void {
  if (next === paused) return;
  paused = next;
  listeners.forEach((l) => l());
}

export function useLoopsPaused(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => paused,
    () => paused,
  );
}
