import { host } from "./canvas";

/** setTimeout and friends for scenes without a browser. The core calls `runTimers` and sleeps until the next one. */

interface Timer {
  at: number;
  every: number | null;
  run: () => void;
}
const timers = new Map<number, Timer>();
let last = 0;

const add = (run: () => void, ms: number, every: boolean) => {
  timers.set(++last, { at: host().now() + Math.max(0, ms || 0), every: every ? Math.max(1, ms || 0) : null, run });
  return last;
};

/** Runs what is due. Milliseconds until the next timer, or -1 when there is none. */
export function runTimers(): number {
  const now = host().now();
  for (const [id, t] of [...timers]) {
    if (t.at > now || !timers.has(id)) continue;
    if (t.every === null) timers.delete(id);
    // Missed beats are skipped, not caught up.
    else t.at = Math.max(t.at + t.every, now + 1);
    t.run();
  }
  let next = Infinity;
  for (const t of timers.values()) next = Math.min(next, t.at);
  return next === Infinity ? -1 : Math.max(0, next - host().now());
}

export function installTimers(): void {
  const clear = (id?: number) => void (id !== undefined && timers.delete(id));
  const g = globalThis as Record<string, unknown>;
  g.setTimeout = (f: () => void, ms: number) => add(f, ms, false);
  g.setInterval = (f: () => void, ms: number) => add(f, ms, true);
  g.clearTimeout = g.clearInterval = clear;
  g.performance ??= { now: () => host().now() };
}
