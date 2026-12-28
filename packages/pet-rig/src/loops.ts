import { useSyncExternalStore } from "react";

/**
 * App-wide controls for every pet animation loop.
 * - paused: the window is hidden (hidden desktop windows keep firing
 *   requestAnimationFrame, so without this they'd animate pets nobody sees).
 * - budget: how often to redraw, so low-end PCs and laptops on battery can
 *   trade smoothness for CPU and GPU time.
 */
export interface FrameBudget {
  /** Minimum ms between redraws during direct interaction (drag, pats, pokes). */
  activeMs: number;
  /** ... while it works along with an agent or your typing. */
  workMs: number;
  /** ... while resting (idle breathing and blinking). */
  calmMs: number;
  /** ... while asleep. */
  sleepMs: number;
}

export const BUDGETS = {
  // 16 ms caps direct interaction at 60 fps: on a 144-240 Hz screen "every frame" costs 2-4x for no visible gain.
  smooth: { activeMs: 16, workMs: 33, calmMs: 50, sleepMs: 100 },
  auto: { activeMs: 16, workMs: 50, calmMs: 100, sleepMs: 200 },
  saver: { activeMs: 33, workMs: 83, calmMs: 160, sleepMs: 250 },
} satisfies Record<string, FrameBudget>;

let paused = false;
let budget: FrameBudget = BUDGETS.smooth;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function setLoopsPaused(next: boolean): void {
  if (next === paused) return;
  paused = next;
  notify();
}

export function setFrameBudget(next: FrameBudget): void {
  budget = next;
}

export function frameBudget(): FrameBudget {
  return budget;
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
