import { host } from "./canvas";

/** Talking to the desktop core from scenes without a browser: requests out, events in. */

export interface Point {
  x: number;
  y: number;
}

const listeners = new Map<string, ((payload: never) => void)[]>();

export function on<T = unknown>(event: string, run: (payload: T) => void): void {
  listeners.set(event, [...(listeners.get(event) ?? []), run]);
}

export function dispatch(event: string, json: string): void {
  const all = listeners.get(event);
  if (!all) return;
  const payload = (json ? JSON.parse(json) : null) as never;
  all.forEach((run) => run(payload));
}

/** Asks the core for something. Answers at once; null when there is no answer. */
export function call<T>(name: string, args: unknown = {}): T | null {
  const answer = host().invoke(name, JSON.stringify(args));
  return answer ? (JSON.parse(answer) as T) : null;
}
