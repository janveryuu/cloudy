/**
 * Pet chores on the farm. A chore is purely visual: it plays after the farm
 * command has already succeeded, so cancelling or dropping one never changes
 * game state.
 */

export type Chore =
  | { kind: "plant"; idx: number; cropId: string }
  | { kind: "water"; idx: number }
  | { kind: "harvest"; idx: number; cropId: string }
  | { kind: "sell"; cropId: string; coins: number }
  | { kind: "unlock"; idx: number }
  /** Ambient: wander over and look at a bed. */
  | { kind: "check"; idx: number }
  /** Ambient: go rest by the well. */
  | { kind: "rest" };

export const isAmbient = (c: Chore) => c.kind === "check" || c.kind === "rest";

/**
 * A small FIFO that refuses work past `max`, so a burst of clicks can't
 * queue a minute of animation. Ambient chores are dropped first.
 */
export class ChoreQueue {
  private items: Chore[] = [];
  constructor(readonly max = 4) {}

  get size(): number {
    return this.items.length;
  }

  /** Add a chore. Returns false when there is no room (play a quick cue instead). */
  push(chore: Chore): boolean {
    if (!isAmbient(chore)) this.items = this.items.filter((c) => !isAmbient(c));
    else if (this.items.length > 0) return false;
    if (this.items.length >= this.max) return false;
    this.items.push(chore);
    return true;
  }

  shift(): Chore | undefined {
    return this.items.shift();
  }

  clear(): void {
    this.items = [];
  }
}

/** Resolve after `ms`, or as soon as `signal` aborts. */
export function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || ms <= 0) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}
