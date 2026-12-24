import { describe, expect, it } from "vitest";
import { fakeCanvas, recorder } from "../../stage/recorder";
import { Brush, type AuraFrame } from "./brush";
import { AURAS } from "./effects";

fakeCanvas();

const at = (f: Partial<AuraFrame>): AuraFrame => ({ t: 1.3, s: 2, e: 0.3, p: null, cx: 0, cy: -2, rx: 18, ry: 14, ground: 8.8, ...f });
const paint = (id: string, side: "back" | "front", f: Partial<AuraFrame>) => {
  const r = recorder();
  AURAS[id]![side](new Brush(r.ctx), at(f));
  expect(r.depth()).toBe(0);
  return r.log;
};

describe.each(Object.keys(AURAS))("%s", (id) => {
  it("paints behind and in front at every moment, with finite numbers", () => {
    for (let i = 0; i < 120; i++) {
      const f = { t: i * 0.37, s: i * 0.61, e: (i % 11) / 10, p: i % 3 ? null : (i % 37) / 36 };
      expect(paint(id, "back", f).length).toBeGreaterThan(5);
      expect(paint(id, "front", f).length).toBeGreaterThan(5);
    }
  });

  it("never holds still", () => {
    for (const side of ["back", "front"] as const) {
      const frames = [0, 0.1, 0.2, 0.3, 0.4].map((d) => paint(id, side, { t: 5 + d, s: 7 + d }).join());
      expect(new Set(frames).size).toBe(5);
    }
  });

  it("changes with effort and bursts when done", () => {
    const calm = [...paint(id, "back", { e: 0.1 }), ...paint(id, "front", { e: 0.1 })];
    expect([...paint(id, "back", { e: 1 }), ...paint(id, "front", { e: 1 })].join()).not.toBe(calm.join());
    expect([...paint(id, "back", { e: 0.1, p: 0.2 }), ...paint(id, "front", { e: 0.1, p: 0.2 })].join()).not.toBe(calm.join());
  });
});

it("lightning strikes at most once in 0.9 seconds, at any effort", () => {
  // A strike adds the bolt's strokes; count where they begin.
  const strokes = (t: number, e: number) => paint("aura_thunder", "back", { t, s: 0, e }).filter((c) => c.startsWith("stroke(")).length;
  for (const e of [0.1, 0.5, 0.7, 1]) {
    const quiet = Math.min(...Array.from({ length: 200 }, (_, i) => strokes(i * 0.05, e)));
    const starts: number[] = [];
    let was = false;
    for (let t = 0; t < 40; t += 0.02) {
      const on = strokes(t, e) > quiet;
      if (on && !was) starts.push(t);
      was = on;
    }
    expect(starts.length).toBeGreaterThan(5);
    for (let i = 1; i < starts.length; i++) expect(starts[i]! - starts[i - 1]!).toBeGreaterThan(0.9);
  }
});
