import { vi } from "vitest";
import type { Host } from "../canvas";

/** The morning the clock starts at. */
const START = new Date(2026, 11, 28, 9, 18).getTime();

/** The core, as the scenes see it, with a clock that only `run` moves. */
export function fakeHost(answers: Record<string, unknown>, asked: Record<string, unknown> = {}) {
  const real = { setTimeout, setInterval, clearTimeout, clearInterval };
  const g = globalThis as unknown as { __host: Host; __event: (e: string, json: string) => void; __frame: () => number };
  const calls: [string, Record<string, unknown>][] = [];
  const lines = new Map<number, string>();
  const layers = new Map<string, number[]>();
  const it = {
    now: 0,
    calls,
    presents: 0,
    names: () => calls.map(([n]) => n),
    last: (name: string) => calls.filter(([n]) => n === name).at(-1)?.[1],
    send: (event: string, payload: unknown = null) => g.__event(event, JSON.stringify(payload)),
    /** Answers `ask` calls, runs frames and moves the clock, as the core would. */
    async run(ms: number) {
      const end = it.now + ms;
      while (it.now < end) {
        await Promise.resolve();
        const wait = g.__frame();
        await Promise.resolve();
        if (wait < 0) break;
        it.now = Math.min(end, it.now + Math.max(1, wait));
        vi.setSystemTime(START + it.now);
      }
      it.now = Math.max(it.now, end);
      await Promise.resolve();
    },
    /** Text drawn into one layer: which numbers name it, in drawing order. */
    text(surface: number, slot: number): string[] {
      const ops = layers.get(`${surface}/${slot}`) ?? [];
      // 17: a line of text; 20: one in Windows' font. Its number follows the paint (kind 0, colour).
      return ops.flatMap((n, i) => ((n === 17 || n === 20) && ops[i + 1] === 0 && lines.has(ops[i + 3]!) ? [lines.get(ops[i + 3]!)!] : []));
    },
    end: () => {
      vi.useRealTimers();
      Object.assign(globalThis, real);
    },
  };
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  g.__host = {
    now: () => it.now,
    string: (kind, id, text) => void (kind === 2 && lines.set(id, text)),
    forget: () => lines.clear(),
    image: () => [1, 64, 64],
    release: () => undefined,
    soft: () => [2, 64, 64],
    frames: () => [3, 48, 48, 80, 4, 48, 48, 80],
    drop: () => undefined,
    live: () => -1,
    tint: () => [200, 100, 50],
    pixels: () => 1,
    layer: (surface, slot, ops, n) => void layers.set(`${surface}/${slot}`, [...ops.slice(0, n)]),
    present: () => void it.presents++,
    measure: () => 10,
    width: (s, size) => s.length * size * 0.55,
    invoke: (name, args) => {
      const a = JSON.parse(args) as Record<string, unknown>;
      calls.push([name, a]);
      if (name === "ask") {
        const { id, name: what } = a as { id: number; name: string };
        void Promise.resolve().then(() => it.send("answer://", what in asked ? { id, value: asked[what] } : { id, error: "nothing" }));
      }
      return name in answers ? JSON.stringify(answers[name]) : "";
    },
    log: (m) => {
      throw new Error(m);
    },
  };
  return it;
}
