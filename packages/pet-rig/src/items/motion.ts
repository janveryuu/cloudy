import type { AgentStatus, PetAction } from "../types";

/**
 * Store item motion, one entry per catalog id (see assets/store/premium/README.md).
 * The art is static; motion is whole-sprite transforms, a few clipped regions
 * (wing halves, a bell, a cape hem) and small sparks drawn on top.
 * Distances are pet units, angles degrees, times seconds.
 */

export type Trigger = "cheer" | "pat" | "drag" | "release" | "type" | "work" | "sleep" | "done" | "stretch" | "need" | "read";

/** A transform about a pivot. */
export interface Fx {
  x?: number;
  y?: number;
  r?: number;
  sx?: number;
  sy?: number;
  /** skewX, degrees. */
  k?: number;
}

/** A small mark drawn on the sprite, at (u, v) of the image plus (dx, dy) units. */
export interface Spark {
  u: number;
  v: number;
  dx?: number;
  dy?: number;
  /** Opacity 0..1. */
  o: number;
  /** Size, pet units. */
  s?: number;
  c: string;
  kind?: "star" | "dot" | "tick" | "glow" | "note" | "petal" | "puff" | "drop" | "bar" | "line" | "cloud";
  /** Rotation, degrees. */
  r?: number;
  /** Lines: where they end, relative to the start. */
  to?: [number, number];
}

export interface Ctx {
  /** Pet clock. */
  t: number;
  /** Reaction progress 0..1, or null when no reaction is playing. */
  p: number | null;
  /** Horizontal drag speed, -1..1 (positive = pulled right); 0 when not dragging. */
  dv: number;
  sleep: boolean;
  typing: boolean;
  /** What the agent is doing, while it works. */
  status?: AgentStatus | null;
  /** Picked up or pulled along. */
  held?: boolean;
  /** Local time is evening or night. */
  night?: boolean;
}

export interface Region {
  /** [u0, v0, u1, v1] of the image. Regions must not overlap. */
  rect: [number, number, number, number];
  pivot: [number, number];
  move: (c: Ctx) => Fx | undefined;
}

export interface ItemMotion {
  /** What starts the reaction. The Store plays it on select regardless. */
  on?: Trigger[];
  /** Reaction length. */
  dur?: number;
  /** Stay at the end pose while the trigger action lasts (sleep). */
  hold?: boolean;
  /** Rotation / scale pivot; defaults to the placement pivot. */
  pivot?: [number, number];
  move?: (c: Ctx) => Fx | undefined;
  regions?: Region[];
  /** Bends the image like cloth (canvas only); `at` gives the shift at 0..1 along the axis. */
  bend?: { axis: "x" | "y"; at: (c: Ctx, q: number) => number; piece?: string };
  /** Items worn in parts (fit.ts): how each named part moves, about its middle. */
  pieces?: Record<string, (c: Ctx) => Fx | undefined>;
  /** The part that carries the sparks. */
  sparksOn?: string;
  sparks?: (c: Ctx) => Spark[];
  /** Jetpack exhaust length, 0..1. */
  plume?: (c: Ctx) => number;
}

// ------------------------------------------------------------------ easing

const TAU = Math.PI * 2;
export const bump = (p: number) => Math.sin(Math.PI * clamp01(p));
export const ease = (p: number) => {
  const q = clamp01(p);
  return q * q * (3 - 2 * q);
};
/** n damped oscillations over the reaction. */
export const damp = (p: number, n: number) => Math.sin(TAU * n * p) * (1 - p);
/** Tip to peak + over, back to peak, then home. */
export const tip = (p: number, peak: number, over = 0) =>
  p < 0.35
    ? (peak + over) * ease(p / 0.35)
    : p < 0.55
      ? peak + over - over * ease((p - 0.35) / 0.2)
      : peak * (1 - ease((p - 0.55) / 0.45));
/** Rise, hold, return: up over [0, a], hold to b, down to 1. */
export const hold = (p: number, a: number, b: number) => (p < a ? ease(p / a) : p < b ? 1 : 1 - ease((p - b) / (1 - b)));
const wave = (t: number, period: number, phase = 0) => Math.sin((TAU * t) / period + phase);
/** 0..1 position in a repeating cycle. */
const cyc = (t: number, period: number, offset = 0) => (((t + offset) % period) + period) % period / period;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const r = (c: Ctx, f: (p: number) => Fx | undefined): Fx | undefined => (c.p == null ? undefined : f(c.p));
const add = (a: Fx | undefined, b: Fx | undefined): Fx | undefined => {
  if (!a) return b;
  if (!b) return a;
  return {
    x: (a.x ?? 0) + (b.x ?? 0),
    y: (a.y ?? 0) + (b.y ?? 0),
    r: (a.r ?? 0) + (b.r ?? 0),
    sx: (a.sx ?? 1) * (b.sx ?? 1),
    sy: (a.sy ?? 1) * (b.sy ?? 1),
    k: (a.k ?? 0) + (b.k ?? 0),
  };
};
/** A glint travelling from (u0, v0) to (u1, v1) over the reaction. */
const sweep = (c: Ctx, u0: number, v0: number, u1: number, v1: number, color: string, s = 1.1): Spark[] =>
  c.p == null ? [] : [{ u: u0 + (u1 - u0) * c.p, v: v0 + (v1 - v0) * c.p, o: bump(c.p), s, c: color }];
/** A glint that flashes once at (u, v). */
const flash = (c: Ctx, u: number, v: number, color: string, s = 1.2, at = 0.5, width = 0.5): Spark[] => {
  if (c.p == null) return [];
  const q = (c.p - (at - width / 2)) / width;
  return q > 0 && q < 1 ? [{ u, v, o: bump(q), s: s * (0.6 + 0.4 * bump(q)), c: color }] : [];
};
/** A mote that rises (dy < 0) or falls over one cycle and fades. */
const drift = (t: number, period: number, offset: number, u: number, v: number, dx: number, dy: number, color: string, kind: Spark["kind"] = "dot", s = 0.7, active = 0.6): Spark | null => {
  const q = cyc(t, period, offset) / active;
  if (q >= 1) return null;
  return { u, v, dx: dx * q, dy: dy * q, o: bump(q), s, c: color, kind };
};
const some = (xs: (Spark | null)[]) => xs.filter((x): x is Spark => x !== null);
/** A soft kick on every beat, 1 falling to 0. */
const beat = (t: number, period: number) => (1 - cyc(t, period)) ** 2;
/** n marks thrown out from (u, v), falling a little, over the reaction. */
const burst = (p: number, n: number, u: number, v: number, reach: number, colors: string[], kind: Spark["kind"], s: number): Spark[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TAU + (i % 3) * 0.3;
    const q = 1 - (1 - clamp01(p)) ** 2;
    const d = reach * q * (0.6 + 0.4 * ((i * 7) % 5) / 4);
    return { u, v, dx: Math.cos(a) * d, dy: Math.sin(a) * d * 0.8 + 5 * p * p, r: p * 260 + i * 40, o: clamp01(p * 12) * (1 - clamp01(p)) ** 0.8, s: s * (1 - 0.3 * p), c: colors[i % colors.length]!, kind };
  });
/** Points that light up in turn. */
const twinkle = (t: number, at: readonly (readonly [number, number])[], color: string, period: number, s: number): Spark[] =>
  at.map(([u, v], i) => {
    const q = cyc(t, period, (i * period) / at.length) / 0.4;
    return { u, v, o: q < 1 ? bump(q) : 0, s: s * (0.6 + 0.5 * bump(Math.min(1, q))), r: q * 45, c: color };
  });
/** Light sliding across a lens. */
const glint = (t: number, period: number, u0: number, v0: number, u1: number, v1: number, color: string, s: number): Spark[] => {
  const q = cyc(t, period) / 0.22;
  return q < 1 ? [{ u: u0 + (u1 - u0) * q, v: v0 + (v1 - v0) * q, o: 0.95 * bump(q), s, c: color }] : [];
};
/** Something light that sways as it falls. */
const flutterDown = (t: number, period: number, offset: number, u: number, v: number, fall: number, sway: number, color: string, s: number): Spark | null => {
  const q = cyc(t, period, offset) / 0.75;
  return q >= 1 ? null : { u, v, dx: sway * Math.sin(q * 9 + offset), dy: fall * q, r: 40 * Math.sin(q * 9 + offset), o: bump(q) ** 0.5, s, c: color, kind: "petal" };
};
const petal = (t: number, period: number, offset: number, u: number, v: number, color: string) => flutterDown(t, period, offset, u, v, 8, 1.4, color, 0.9);
const feather = (t: number, period: number, offset: number, u: number, v: number) => flutterDown(t, period, offset, u, v, 9, 2, "#FFF4E0", 1.25);
/** A music note drifting up and out. */
const note = (t: number, period: number, offset: number, u: number, v: number, dx: number, color: string): Spark | null => {
  const q = cyc(t, period, offset) / 0.8;
  return q >= 1 ? null : { u, v, dx: dx * q + 0.7 * Math.sin(q * 8), dy: -7 * q, r: 14 * Math.sin(q * 8), o: bump(q) ** 0.6, s: 1.05, c: color, kind: "note" };
};
/** A drop that swells at the edge, then lets go. */
const drop = (t: number, period: number, offset: number, u: number, v: number): Spark | null => {
  const q = cyc(t, period, offset);
  if (q > 0.8) return null;
  const fall = Math.max(0, (q - 0.4) / 0.4);
  return { u, v, dy: 5 * fall * fall, o: 0.95 * (1 - fall ** 3), s: 0.75 * clamp01(q / 0.4), c: "#8FD3FF", kind: "drop" };
};
const steam = (t: number, u: number, v: number, o: number): Spark[] =>
  some([0, 1, 2].map((i) => { const s = drift(t, 2.4, i * 0.8, u + (i - 1) * 0.1, v, 0, -4.4, "#D9E2EE", "puff", 0.7, 0.98); return s && { ...s, dx: 0.6 * Math.sin((s.dy ?? 0) * 1.5 + i), o: s.o * o }; }));
/** Comes in, sits on (u, v) beating its wings, and leaves. */
const butterfly = (t: number, u: number, v: number, period: number): Spark[] => {
  const q = cyc(t, period);
  if (q > 0.8) return [];
  const far = q < 0.25 ? 1 - ease(q / 0.25) : q > 0.6 ? ease((q - 0.6) / 0.2) : 0;
  const wing = Math.abs(Math.sin(t * (far > 0.02 ? 15 : 4)));
  const [dx, dy] = [far * 9 * (q < 0.4 ? 1 : -1) + far * Math.sin(t * 5), -1.4 - far * 7 + far * Math.cos(t * 7)];
  const o = clamp01(1.4 - far * 1.4);
  return [-1, 1].map((side): Spark => ({ u, v, dx: dx + side * (0.25 + 0.6 * wing), dy, r: side * 40, s: 0.55 + 0.6 * wing, o, c: side < 0 ? "#8FB8FF" : "#A8C8FF", kind: "petal" }));
};
/** Bird wings: slow at rest, hard when lifted. */
const flap = (c: Ctx, side: 1 | -1): Fx => {
  const w = c.sleep ? 0.25 * wave(c.t, 4.6) : c.held ? wave(c.t, 0.36) : wave(c.t, 2.7);
  const big = c.held ? 20 : 6;
  return { r: side * (big * w + (c.p == null ? 0 : 24 * Math.sin(TAU * 3 * c.p) * (1 - c.p))) + 8 * c.dv, sx: 1 - (c.held ? 0.16 : 0.05) * (1 - w) * 0.5 };
};
/** Moth wings fold towards the back: they narrow rather than turn. */
const flutter = (c: Ctx, side: 1 | -1): Fx => {
  const fast = c.held || c.p != null;
  const w = 0.5 + 0.5 * wave(c.t, c.sleep ? 5 : fast ? 0.24 : 2.2);
  const depth = c.sleep ? 0.3 : fast ? 0.42 * (c.p == null ? 1 : bump(c.p)) : 0.22;
  return { sx: 1 - depth * w, r: side * -4 * w + 6 * c.dv };
};

// ------------------------------------------------------------------ table

export const MOTIONS: Record<string, ItemMotion> = {
  // Every worn item has three layers: something that always moves, a lag when
  // the pet is pulled about, and a reaction to what is happening.

  // ---- head
  party_hat: {
    on: ["cheer", "done"],
    dur: 1.1,
    // The tip wobbles; the brim stays put.
    bend: { axis: "y", at: (c, v) => (1 - v) ** 2 * (0.7 * wave(c.t, 2.6) - 3 * c.dv + (c.p == null ? 0 : 2 * damp(c.p, 3))) },
    sparks: (c) => (c.p == null ? [] : burst(c.p, 14, 0.5, 0.1, 9, ["#FFD36B", "#FF7A9A", "#7FE3FF", "#B6F08A"], "dot", 1.2)),
  },
  beanie: {
    on: ["pat"],
    dur: 0.6,
    move: (c) => add(c.sleep ? { y: 0.9 } : undefined, r(c, (p) => ({ sy: 1 - 0.1 * bump(p), sx: 1 + 0.04 * bump(p) }))),
    // Pompom: heavy, on a short thread.
    bend: { axis: "y", at: (c, v) => (v > 0.32 ? 0 : (1 - v / 0.32) * (0.35 * wave(c.t, 2.1) - 2.4 * c.dv + (c.typing ? 0.6 * wave(c.t, 0.34) : 0) + (c.p == null ? 0 : 1.6 * damp(c.p, 2)))) },
  },
  flower_crown: {
    on: ["pat", "cheer"],
    dur: 1.3,
    bend: { axis: "x", at: (c, u) => 0.22 * wave(c.t, 2.8, u * 9) - (c.p == null ? 0 : 0.7 * bump(c.p * 1.6 - u * 0.6)) },
    sparks: (c) => [
      ...some([petal(c.t, 6.5, 0, 0.15, 0.5, "#FFB3C7"), petal(c.t, 6.5, 3.2, 0.85, 0.45, "#FFF3DC")]),
      ...(c.p == null ? [] : [0, 1, 2, 3, 4, 5].map((i): Spark => ({ u: 0.12 + i * 0.15, v: 0.35, dx: 2.4 * Math.sin(c.p! * 5 + i * 2), dy: 9 * c.p! * (0.6 + 0.1 * i), r: c.p! * 300 + i * 60, o: bump(Math.min(1, c.p! * 1.02)), s: 0.95, c: i % 2 ? "#FF9FBF" : "#FFF3DC", kind: "petal" }))),
    ],
  },
  headphones: {
    on: ["cheer", "pat"],
    dur: 0.7,
    pieces: {
      band: (c) => ({ y: -0.12 * beat(c.t, c.typing ? 0.42 : 0.7) }),
      cupL: (c) => ({ sx: 1 + (c.typing ? 0.1 : 0.05) * beat(c.t, c.typing ? 0.42 : 0.7), sy: 1 + (c.typing ? 0.1 : 0.05) * beat(c.t, c.typing ? 0.42 : 0.7) }),
      cupR: (c) => ({ sx: 1 + (c.typing ? 0.1 : 0.05) * beat(c.t, c.typing ? 0.42 : 0.7), sy: 1 + (c.typing ? 0.1 : 0.05) * beat(c.t, c.typing ? 0.42 : 0.7) }),
    },
    sparksOn: "band",
    // Notes float off the cups; bars dance over the band while it works.
    sparks: (c) =>
      c.sleep
        ? []
        : [
            ...some([note(c.t, 3.4, 0, 1.02, 0.5, 3.2, "#7FC8FF"), note(c.t, 3.4, 1.7, -0.02, 0.5, -3.2, "#6FE0C8")]),
            ...(c.typing || c.p != null ? [0, 1, 2, 3, 4].map((i): Spark => ({ u: 0.36 + i * 0.07, v: 0, dy: -0.4, o: 0.95, s: 0.6 + 1.7 * Math.abs(Math.sin(c.t * (5 + i * 1.3) + i * 1.7)), c: ["#6FE0C8", "#7FC8FF", "#B99BFF", "#7FC8FF", "#6FE0C8"][i]!, kind: "bar" })) : []),
          ],
  },
  crown: {
    on: ["cheer", "done"],
    dur: 0.9,
    move: (c) => add(c.dv ? { r: -9 * c.dv, x: -0.8 * c.dv } : undefined, r(c, (p) => ({ y: -2.2 * bump(p), r: 8 * damp(p, 1) }))),
    sparks: (c) => {
      const q = cyc(c.t, 3.6) / 0.35;
      const tips: [number, number][] = [[0.09, 0.26], [0.5, 0.08], [0.91, 0.26]];
      return [
        ...(q < 1 ? [{ u: 0.18 + 0.64 * q, v: 0.7, o: bump(q), s: 0.9, c: "#FFF6CF" }] : []),
        ...(c.p == null ? [] : tips.map(([u, v], i): Spark => ({ u, v, o: bump(clamp01(c.p! * 1.6 - i * 0.2)), s: 1.5, r: c.p! * 90, c: "#FFF1A8" }))),
      ];
    },
  },
  wizard_hat: {
    on: ["cheer", "done"],
    dur: 1,
    bend: { axis: "y", at: (c, v) => (v > 0.62 ? 0 : (1 - v / 0.62) ** 1.6 * (0.9 * wave(c.t, 3.4) - 3.4 * c.dv + (c.status === "thinking" ? 0.5 * wave(c.t, 0.9) : 0) + (c.p == null ? 0 : 2.4 * damp(c.p, 2)))) },
    sparks: (c) => [
      ...twinkle(c.t, [[0.3, 0.5], [0.72, 0.42], [0.5, 0.2]], "#FFE9A8", 2.7, 0.75),
      ...(c.status === "thinking" ? some([0, 1, 2].map((i) => drift(c.t, 1.5, i * 0.5, 0.75 + i * 0.05, 0.12, 1.4 - i, -3.4, ["#D7B8FF", "#FFE08A", "#9BE8FF"][i]!, "star", 0.8, 0.95))) : []),
      ...(c.p == null ? [] : burst(c.p, 9, 0.75, 0.15, 7, ["#D7B8FF", "#FFE08A", "#9BE8FF"], "star", 1)),
    ],
  },
  pilot_helmet: {
    on: ["work", "done"],
    dur: 0.8,
    // Straps at the bottom swing, the shell does not.
    bend: { axis: "y", at: (c, v) => (v < 0.8 ? 0 : ((v - 0.8) / 0.2) * (0.25 * wave(c.t, 2.4) - 1.6 * c.dv)) },
    sparks: (c) => {
      const q = cyc(c.t, 4.2) / 0.3;
      return [...(q < 1 ? [{ u: 0.26 + 0.5 * q, v: 0.29, o: bump(q), s: 1.3, c: "#E8FFFF" }] : []), ...sweep(c, 0.24, 0.3, 0.76, 0.28, "#7FF3FF", 1.8)];
    },
  },
  pirate_hat: {
    on: ["pat", "release", "cheer"],
    dur: 0.8,
    move: (c) => add({ r: 1.2 * wave(c.t, 3.2) - 7 * c.dv }, r(c, (p) => ({ r: tip(p, 13, 3), y: -1.6 * bump(p) }))),
    sparks: (c) => twinkle(c.t, [[0.5, 0.46]], "#FFE6A0", 3.8, 0.9),
  },
  ninja_band: {
    on: ["release", "done"],
    dur: 0.7,
    // Only the tails move: they ripple at rest and stream when pulled.
    bend: { axis: "x", at: (c, u) => (u < 0.76 ? 0 : ((u - 0.76) / 0.24) * ((0.7 + 1.6 * Math.abs(c.dv)) * Math.sin(c.t * (3 + 7 * Math.abs(c.dv)) - u * 16) - 2.4 * Math.abs(c.dv) + (c.p == null ? 0 : 2 * damp(c.p, 3)))) },
    sparks: (c) => (c.p == null ? twinkle(c.t, [[0.39, 0.32]], "#E9E2FF", 4.4, 0.8) : flash(c, 0.39, 0.32, "#FFFFFF", 1.7, 0.3, 0.6)),
  },
  rainbell_hood: {
    on: ["pat", "need"],
    dur: 1.1,
    regions: [{ rect: [0.43, 0.33, 0.57, 0.5], pivot: [0.5, 0.34], move: (c) => ({ r: 4 * wave(c.t, 2.2) - 10 * c.dv + (c.status === "needs-you" ? 9 * wave(c.t, 0.42) : 0) + (c.p == null ? 0 : 10 * damp(c.p, 4)) }) }],
    sparks: (c) => [
      ...some([drop(c.t, 3.1, 0, 0.06, 0.72), drop(c.t, 3.1, 1.2, 0.95, 0.72), drop(c.t, 3.1, 2.2, 0.24, 0.92)]),
      ...(c.status === "needs-you" ? some([note(c.t, 1.1, 0, 0.62, 0.42, 2.6, "#FFE08A"), note(c.t, 1.1, 0.55, 0.38, 0.42, -2.6, "#FFE08A")]) : []),
    ],
  },
  comet_clip: {
    on: ["cheer", "done"],
    dur: 0.9,
    move: (c) => ({ r: 5 * wave(c.t, 2.3) }),
    sparks: (c) => [
      ...some([0, 1, 2].map((i) => drift(c.t, 1.8, i * 0.6, 0.9, 0.55, 3.2, 0.8 - i * 0.5, ["#9BFFDF", "#FFC6A0", "#FFFFFF"][i]!, "dot", 0.7, 0.95))),
      // Shoots over the head and comes back round.
      ...(c.p == null ? [] : [0, 1, 2, 3, 4].map((i): Spark => { const q = clamp01(c.p! - i * 0.05); return { u: 0.3, v: 0.5, dx: -14 * q, dy: -9 * bump(q), o: bump(q) * (1 - i * 0.18), s: 1.7 - i * 0.28, r: q * 200, c: i ? "#9BFFDF" : "#FFFFFF" }; })),
    ],
  },
  tea_garden_bonnet: {
    on: ["pat", "cheer"],
    dur: 1,
    // The flower end nods; the leaves barely stir.
    move: (c) => r(c, (p) => ({ r: 4 * damp(p, 2) })),
    bend: { axis: "x", at: (c, u) => 0.12 * wave(c.t, 3.4, u * 6) + (u < 0.6 ? 0 : ((u - 0.6) / 0.4) ** 1.5 * (0.7 * wave(c.t, 2.6) + (c.sleep ? 0.9 : 0) + 1.4 * Math.abs(c.dv) - (c.p == null ? 0 : 1.8 * bump(c.p)))) },
    // A butterfly visits, unless the pet is being moved.
    sparks: (c) => (c.held ? [] : butterfly(c.t, 0.8, 0.2, 9)),
  },

  // ---- face
  round_glasses: {
    on: ["stretch", "read"],
    dur: 0.9,
    move: (c) => add(c.dv ? { y: 0.3 * Math.abs(c.dv), r: -3 * c.dv } : undefined, r(c, (p) => ({ y: 1 * hold(p, 0.25, 0.5) * (p < 0.5 ? 1 : 1), r: 3 * damp(p, 1) }))),
    sparks: (c) => glint(c.t, 3.4, 0.12, 0.4, 0.42, 0.25, "#FFFFFF", 0.9).concat(glint(c.t - 0.25, 3.4, 0.62, 0.4, 0.9, 0.25, "#FFFFFF", 0.9)),
  },
  sunglasses: {
    on: ["cheer", "done"],
    dur: 0.95,
    // Done: they drop in from above and land.
    move: (c) => add(c.dv ? { r: -4 * c.dv } : undefined, r(c, (p) => ({ y: p < 0.45 ? -9 * (1 - ease(p / 0.45)) * (p < 0.02 ? p / 0.02 : 1) : 0.7 * bump((p - 0.45) / 0.25), r: p < 0.45 ? 14 * bump(p / 0.45) : 0 }))),
    sparks: (c) => [...glint(c.t, 4, 0.1, 0.7, 0.45, 0.15, "#FFFFFF", 1), ...flash(c, 0.86, 0.12, "#FFFFFF", 2, 0.72, 0.5)],
  },
  eyepatch: {
    on: ["pat", "release"],
    dur: 0.7,
    pivot: [0.36, 0.2],
    move: (c) => add({ sy: 1 + 0.012 * wave(c.t, 3) }, r(c, (p) => ({ sy: 1 - 0.5 * bump(p), y: -0.8 * bump(p) }))),
    sparks: (c) => twinkle(c.t, [[0.36, 0.4]], "#FFD27A", 3.6, 0.8),
  },
  ninja_mask: {
    pivot: [0.5, 0],
    // Breathing: slow asleep, quick while running a command.
    move: (c) => { const run = c.status === "running" || c.typing; return { sy: 1 + (c.sleep ? 0.05 : run ? 0.07 : 0.035) * wave(c.t, c.sleep ? 4.4 : run ? 0.8 : 3), sx: 1 + (run ? 0.02 : 0.008) * wave(c.t, run ? 0.8 : 3) }; },
    sparks: (c) => (c.status === "running" ? some([drift(c.t, 1.6, 0, 0.98, 0.4, 3, -1, "#EDEBFF", "puff", 0.7, 0.6)]) : []),
  },
  aurora_visor: {
    on: ["work"],
    dur: 0.7,
    sparks: (c) => {
      const q = cyc(c.t, 4) * 1;
      const hue = ["#9BFFDF", "#9BD8FF", "#D7B8FF", "#FFB8E6"];
      const flow = [0, 1, 2, 3].map((i): Spark => { const u = (q + i / 4) % 1; return { u: 0.1 + 0.8 * u, v: 0.16, o: 0.75 * bump(u), s: 0.9, c: hue[i]!, kind: "glow" }; });
      if (c.status !== "searching") return [...flow, ...sweep(c, 0.12, 0.3, 0.88, 0.3, "#FFFFFF", 1.3)];
      // Searching: a scan line passes to and fro.
      const u = 0.5 + 0.36 * wave(c.t, 1.6);
      return [...flow, { u, v: 0.12, to: [0, 3.8], o: 0.9, c: "#B8FFF0", kind: "line" }, { u, v: 0.45, o: 0.6, s: 1.5, c: "#9BFFDF", kind: "glow" }];
    },
  },
  constellation_freckles: {
    on: ["pat", "cheer"],
    dur: 0.8,
    sparks: (c) => {
      const L: [number, number][] = [[0.06, 0.3], [0.13, 0.62], [0.22, 0.38]];
      const R: [number, number][] = [[0.78, 0.38], [0.87, 0.62], [0.94, 0.3]];
      const all = [...L, ...R];
      const join = c.status === "thinking" ? 0.85 : c.p == null ? 0 : bump(c.p);
      return [...twinkle(c.t, all, "#FFE2A8", 2.4, 0.95), ...(join > 0.02 ? [L, R].flatMap((s) => [0, 1].map((i): Spark => ({ u: s[i]![0], v: s[i]![1], to: [(s[i + 1]![0] - s[i]![0]) * 14.9, (s[i + 1]![1] - s[i]![1]) * 4.8], o: 0.8 * join, c: "#FFD27A", kind: "line" }))) : [])];
    },
  },

  // ---- hands
  coffee: {
    on: ["cheer", "pat"],
    dur: 1.2,
    move: (c) => add({ r: 1.5 * wave(c.t, 3) + 10 * c.dv }, r(c, (p) => ({ y: -2.2 * hold(p, 0.3, 0.65), x: -1.6 * hold(p, 0.3, 0.65), r: -18 * hold(p, 0.35, 0.6) }))),
    sparks: (c) => steam(c.t, 0.45, 0.02, c.sleep ? 0.35 : 0.8),
  },
  wand: {
    on: ["cheer", "done"],
    dur: 1,
    move: (c) => add({ r: 4 * wave(c.t, 2.6) + 14 * c.dv }, r(c, (p) => ({ r: 34 * tip(p, 1, 0.2) - 10 * bump(p) }))),
    sparks: (c) => [
      { u: 0.7, v: 0.16, o: 0.35 + 0.3 * wave(c.t, 1.7), s: 1.7, c: "#FFF0A8", kind: "glow" },
      ...some([drift(c.t, 1.6, 0, 0.7, 0.16, 1.8, 2.6, "#FFE08A", "star", 0.65, 0.9), drift(c.t, 1.6, 0.8, 0.7, 0.16, -1.2, 2.4, "#D7B8FF", "star", 0.6, 0.9)]),
      ...(c.p == null || c.p < 0.3 ? [] : burst((c.p - 0.3) / 0.7, 12, 0.7, 0.14, 8, ["#FFE08A", "#D7B8FF", "#9BE8FF"], "star", 1.1)),
    ],
  },
  lightsword: {
    on: ["cheer", "done"],
    dur: 0.8,
    move: (c) => add({ r: 2 * wave(c.t, 2.8) + 16 * c.dv + (c.status === "running" ? 16 * wave(c.t, 1.1) : 0) }, r(c, (p) => ({ r: -46 * bump(Math.min(1, p * 1.7)) * (p < 0.6 ? 1 : 0) + 12 * damp(p, 1) }))),
    sparks: (c) => {
      const hum = 0.3 + 0.08 * Math.sin(c.t * 23) + 0.08 * wave(c.t, 1.4);
      return [0.12, 0.28, 0.44, 0.58].map((v, i): Spark => ({ u: 0.82 - i * 0.115, v, o: hum + (c.p == null ? 0 : 0.5 * bump(c.p)), s: 1.5, c: "#8FF6FF", kind: "glow" }));
    },
  },
  cutlass: {
    on: ["cheer", "done"],
    dur: 0.9,
    move: (c) => add({ r: 3 * wave(c.t, 3) + 12 * c.dv }, r(c, (p) => ({ r: -360 * ease(p), y: -2.2 * bump(p) }))),
    sparks: (c) => [...glint(c.t, 3.6, 0.4, 0.6, 0.86, 0.1, "#FFF6DC", 1), ...(c.p == null ? [] : flash(c, 0.86, 0.1, "#FFFFFF", 1.8, 0.75, 0.5))],
  },
  shuriken: {
    on: ["cheer", "release"],
    dur: 0.9,
    // Fast while the agent works, thrown and caught when it cheers.
    move: (c) => add({ r: c.sleep ? 0 : c.t * (c.status || c.typing ? 520 : 60) }, r(c, (p) => ({ x: 7 * bump(p), y: -9 * bump(p) }))),
    sparks: (c) => (c.status || c.typing || c.p != null ? some([drift(c.t, 0.6, 0, 0.5, 0.5, 2.6, -0.6, "#DDE6FF", "tick", 0.6, 0.9), drift(c.t, 0.6, 0.3, 0.5, 0.5, -2.6, 0.6, "#DDE6FF", "tick", 0.6, 0.9)]) : []),
  },
  pocket_lantern: {
    on: ["sleep"],
    dur: 0.9,
    hold: true,
    move: (c) => add({ r: 5 * wave(c.t, 2.4) - 30 * c.dv }, r(c, (p) => ({ y: 0.8 * ease(p) }))),
    sparks: (c) => {
      const lit = (c.night ? 1 : 0.62) * (c.p == null ? 1 : 1 - 0.35 * ease(c.p)) * (0.86 + 0.1 * Math.sin(c.t * 11) + 0.06 * Math.sin(c.t * 17.3));
      return [
        { u: 0.5, v: 0.62, o: 0.55 * lit, s: 5.2, c: "#FFB84D", kind: "glow" },
        { u: 0.5, v: 0.62, o: 0.8 * lit, s: 2.4, c: "#FFE09A", kind: "glow" },
        ...some([drift(c.t, 2.6, 0, 0.5, 0.4, 0.8, -3.4, "#FFD98A", "dot", 0.45, 0.8), drift(c.t, 2.6, 1.3, 0.5, 0.4, -0.9, -3, "#FFD98A", "dot", 0.4, 0.8)]),
      ];
    },
  },
  cloud_tea: {
    on: ["pat", "cheer"],
    dur: 1.1,
    move: (c) => add({ r: 1.4 * wave(c.t, 3.2) + 8 * c.dv }, r(c, (p) => ({ y: -0.9 * hold(p, 0.3, 0.6) }))),
    // A tiny cloud hangs over the cup and rains into it.
    sparks: (c) => {
      const y = -4.2 + 0.3 * wave(c.t, 2.9);
      const rain = c.p != null || cyc(c.t, 7) > 0.45;
      return [
        ...(rain ? some([0, 1, 2].map((i) => drift(c.t, 0.75, i * 0.25, 0.32 + i * 0.1, 0, 0, -0.6, "#8FD3FF", "tick", 0.55, 0.95))).map((s) => ({ ...s, dy: y + 0.9 + 2.6 * cyc(c.t + (s.u - 0.32) * 2.5, 0.75) })) : []),
        { u: 0.62, v: 0, dy: y, o: 1, s: 0.95, c: "#FFFFFF", kind: "cloud" },
      ];
    },
  },
  field_notebook: {
    on: ["work", "read"],
    dur: 0.6,
    move: (c) => add({ r: 1.6 * wave(c.t, 3.4) + 9 * c.dv }, r(c, (p) => ({ r: 9 * bump(p) }))),
    // Loose corner lifts in the breeze.
    bend: { axis: "x", at: (c, u) => (u < 0.45 ? 0 : ((u - 0.45) / 0.55) * (0.28 * wave(c.t, 1.9, u * 5) - 0.8 * Math.abs(c.dv))) },
    sparks: (c) => (c.status && c.status !== "needs-you" ? [0, 1, 2].map((i): Spark => ({ u: 0.4, v: 0.35 + i * 0.14, to: [2.1 * clamp01(cyc(c.t, 2.4) * 3.4 - i), 0], o: 0.8, c: "#5B4A3A", kind: "line" })) : []),
  },

  // ---- back
  cape: {
    on: ["release", "done", "cheer"],
    dur: 1,
    // Ripples run down the cloth; pulled along, it streams out behind.
    bend: {
      piece: "cloth",
      axis: "y",
      at: (c, v) => {
        const loose = Math.max(0, v - 0.18) / 0.82;
        const pull = Math.abs(c.dv);
        return loose ** 1.3 * ((0.9 + 1.4 * pull) * Math.sin(c.t * (2.1 + 6 * pull) - v * 6) - 9 * c.dv + (c.p == null ? 0 : 4 * damp(c.p, 2)));
      },
    },
    pieces: { cloth: (c) => ({ sx: 1 + 0.015 * wave(c.t, 3.1) + (c.p == null ? 0 : 0.12 * bump(c.p)) }), collar: (c) => ({ sy: 1 + 0.02 * wave(c.t, 3.1), r: -4 * c.dv }) },
    sparksOn: "collar",
    sparks: (c) => twinkle(c.t, [[0.54, 0.16]], "#FFF1B8", 3.3, 0.9),
  },
  wings: {
    on: ["cheer", "done"],
    dur: 1.1,
    regions: [
      { rect: [0, 0, 0.5, 1], pivot: [0.47, 0.6], move: (c) => flap(c, -1) },
      { rect: [0.5, 0, 1, 1], pivot: [0.53, 0.6], move: (c) => flap(c, 1) },
    ],
    sparks: (c) => some([feather(c.t, 7, 0, 0.1, 0.6), feather(c.t, 7, 3.6, 0.9, 0.55), ...(c.held ? [feather(c.t, 1.6, 0, 0.2, 0.7), feather(c.t, 1.6, 0.8, 0.8, 0.7)] : [])]),
  },
  jetpack: {
    on: ["cheer", "done"],
    dur: 1.1,
    move: (c) => ({ x: c.held ? 0.18 * Math.sin(c.t * 47) : 0, y: 0.1 * wave(c.t, 1.3) }),
    // A pilot light always; full burn when lifted or celebrating.
    plume: (c) => (c.sleep ? 0 : Math.max(0.16 + 0.05 * Math.sin(c.t * 19), c.held ? 0.85 + 0.15 * Math.sin(c.t * 31) : 0, c.p == null ? 0 : hold(c.p, 0.15, 0.7))),
    sparks: (c) => {
      const lamp = 0.35 + 0.35 * Math.max(0, wave(c.t, 1.6));
      const out: Spark[] = [{ u: 0.2, v: 0.5, o: lamp, s: 1.6, c: "#7FF3FF", kind: "glow" }, { u: 0.8, v: 0.5, o: lamp, s: 1.6, c: "#7FF3FF", kind: "glow" }];
      if (c.held || c.p != null) for (const u of [0.2, 0.8]) for (let i = 0; i < 3; i++) { const s = drift(c.t, 0.9, i * 0.3 + u, u, 1.02, (u - 0.5) * 9, 2.2, "#E9E4EE", "puff", 1.3, 0.98); if (s) out.push(s); }
      return out;
    },
  },
  moth_wings: {
    on: ["pat", "cheer"],
    dur: 1,
    regions: [
      { rect: [0, 0, 0.5, 1], pivot: [0.5, 0.4], move: (c) => flutter(c, -1) },
      { rect: [0.5, 0, 1, 1], pivot: [0.5, 0.4], move: (c) => flutter(c, 1) },
    ],
    sparks: (c) => some([0, 1, 2, 3, 4].map((i) => drift(c.t, 3.6, i * 0.72, [0.12, 0.84, 0.3, 0.72, 0.92][i]!, 0.45, (i % 2 ? 1 : -1) * 1.2, 4, ["#CFF5C8", "#FFF3C4"][i % 2]!, "dot", 0.6, 0.9))),
  },
  weather_satchel: {
    on: ["release", "pat"],
    dur: 0.8,
    move: (c) => add({ r: 1.5 * wave(c.t, 2.9) + 12 * c.dv }, r(c, (p) => ({ r: 10 * damp(p, 2) }))),
    // A little cloud peeks out and ducks back in; by night it is the moon.
    sparks: (c) => {
      const up = c.p != null ? bump(c.p) : hold(clamp01(cyc(c.t, 6) / 0.7), 0.25, 0.75) * (cyc(c.t, 6) < 0.7 ? 1 : 0);
      const y = 1.4 - 2.6 * up;
      if (c.night) return [{ u: 0.52, v: 0.2, dy: y, o: up * 0.5, s: 2.6, c: "#FFE9A8", kind: "glow" }, { u: 0.52, v: 0.2, dy: y, o: up, s: 1.1, c: "#FFF3C4", kind: "puff" }];
      return [{ u: 0.52, v: 0.2, dy: y, o: clamp01(up * 1.6), s: 0.9 * (0.5 + 0.5 * up), c: "#FFFFFF", kind: "cloud" }];
    },
  },

  // ---- friends
  kitten: {
    on: ["pat"],
    dur: 0.55,
    pivot: [0.5, 1],
    move: (c) => add({ sy: 1 + 0.015 * wave(c.t, 3) }, r(c, (p) => ({ y: -0.3 * bump(p), r: -3 * bump(p) }))),
  },
  duckling: { on: ["release"], dur: 0.62, pivot: [0.5, 1], move: (c) => r(c, (p) => ({ y: -0.5 * Math.abs(Math.sin(TAU * p)), r: 5 * Math.sin(TAU * p) })) },
  owl: {
    on: ["work"],
    dur: 0.6,
    pivot: [0.5, 1],
    move: (c) => (c.sleep ? { sy: 0.97 } : r(c, (p) => ({ r: 5 * bump(p) }))),
  },
  robot: {
    on: ["done"],
    dur: 0.49,
    pivot: [0.5, 1],
    move: (c) => r(c, (p) => ({ y: -0.5 * bump(p) })),
    sparks: (c) => sweep(c, 0.3, 0.35, 0.7, 0.35, "#7BFFCB", 0.9),
  },
  parrot: { on: ["pat"], dur: 0.62, pivot: [0.5, 1], move: (c) => r(c, (p) => ({ r: 4 * Math.abs(Math.sin(TAU * p)) })) },
  frog: {
    on: ["cheer"],
    dur: 0.6,
    pivot: [0.5, 1],
    move: (c) =>
      r(c, (p) =>
        p < 0.2
          ? { sy: 1 - 0.08 * bump(p / 0.2 / 2), sx: 1 + 0.04 * bump(p / 0.2 / 2) }
          : p < 0.8
            ? { y: -1.4 * bump((p - 0.2) / 0.6) }
            : { sy: 1 - 0.06 * bump((p - 0.8) / 0.2), sx: 1 + 0.04 * bump((p - 0.8) / 0.2) },
      ),
  },
  friend_moth: {
    on: ["pat"],
    dur: 0.58,
    move: (c) => add({ y: 0.7 * wave(c.t, 3.8) * (c.sleep ? 0.3 : 1) }, r(c, (p) => ({ sx: 1 - 0.12 * bump(p) }))),
  },
  friend_snail: { on: ["release"], dur: 0.85, pivot: [0.5, 1], move: (c) => r(c, (p) => ({ x: -2 * (1 - ease(p)), r: 3 * bump(p) })) },
  friend_fox: {
    on: ["sleep"],
    dur: 0.8,
    hold: true,
    pivot: [0.5, 1],
    move: (c) => r(c, (p) => ({ sy: 1 - 0.05 * ease(p) })),
    sparks: (c) => [{ u: 0.5, v: 0.08, o: c.p == null ? 0.5 : 0.5 - 0.25 * ease(c.p), s: 1.8, c: "#FFC56B", kind: "glow" }],
  },
  friend_otter: { on: ["pat"], dur: 0.63, pivot: [0.5, 1], move: (c) => r(c, (p) => ({ y: p < 0.3 ? 0.3 * bump(p / 0.3) : -0.6 * bump((p - 0.3) / 0.7) })) },
  friend_axolotl: {
    on: ["cheer"],
    dur: 0.6,
    move: (c) => add({ r: 2.5 * wave(c.t, 3.8) * (c.sleep ? 0.3 : 1) }, r(c, (p) => ({ y: -0.7 * bump(p) }))),
  },
  friend_puffin: { on: ["done"], dur: 0.55, pivot: [0.5, 1], move: (c) => r(c, (p) => ({ r: 5 * bump(p), sx: 1 - 0.05 * damp(p, 1) })) },
  friend_jelly: {
    move: (c) => {
      const w = wave(c.t, 4.2) * (c.sleep ? 0.3 : 1);
      // Descending (w falling) stretches the ribbons a little.
      const falling = Math.cos((TAU * c.t) / 4.2) < 0 ? 1 : 0;
      return { y: -0.9 * w, sy: 1 + 0.05 * falling * Math.abs(w) };
    },
  },
  friend_turtle: {
    on: ["release", "done"],
    dur: 0.62,
    pivot: [0.5, 1],
    move: (c) => r(c, (p) => ({ r: 3 * Math.sin(TAU * p) })),
    sparks: (c) => flash(c, 0.55, 0.12, "#FFE08A", 1.2),
  },
  friend_manta: {
    move: (c) => {
      const a = c.sleep ? 0.3 : 1;
      const x = wave(c.t, 4) + 0.3 * wave(c.t, 2, 1);
      return { x: 1.1 * x * a * 0.77, r: 4 * Math.cos((TAU * c.t) / 4) * a };
    },
  },
  friend_firefly: {
    move: (c) => {
      const a = c.sleep ? 0.3 : 1;
      return { x: 1.2 * wave(c.t, 4.6) * a, y: 0.6 * Math.sin((2 * TAU * c.t) / 4.6) * a };
    },
    sparks: (c) => [{ u: 0.35, v: 0.7, o: 0.25 + 0.45 * Math.max(0, wave(c.t, 4.6, Math.PI)), s: 2, c: "#FFD36B", kind: "glow" }],
  },

  // ---- auras
  aura_arcane: {
    on: ["cheer"],
    dur: 0.9,
    pivot: [0.5, 0.5],
    move: (c) => ({ sx: 1 + 0.02 * wave(c.t, 5.4), sy: 1 + 0.02 * wave(c.t, 5.4) }),
    sparks: (c) =>
      c.p == null
        ? []
        : [
            { u: 0.12, v: 0.4, dy: -1.1 * c.p, o: 1 - c.p, s: 1.2, c: "#C9A6FF" },
            { u: 0.88, v: 0.45, dy: -1.1 * c.p, o: 1 - c.p, s: 1.2, c: "#C9A6FF" },
          ],
  },
  aura_stars: {
    on: ["done"],
    dur: 0.8,
    sparks: (c) => {
      const a = cyc(c.t, 5.8) * TAU;
      const out: Spark[] = [{ u: 0.5 + 0.44 * Math.cos(a), v: 0.6 + 0.3 * Math.sin(a), o: 0.9, s: 1.1, c: "#BFE6FF" }];
      if (c.p != null) out.push({ u: 0.86 - 0.12 * c.p, v: 0.1 + 0.1 * c.p, o: bump(c.p), s: 1.3, c: "#E7F7FF" });
      return out;
    },
  },
  aura_waves: {
    on: ["cheer"],
    dur: 0.9,
    regions: [
      { rect: [0, 0, 0.5, 1], pivot: [0.25, 0.8], move: (c) => ({ y: -0.6 * Math.max(0, wave(c.t, 4.8)) }) },
      { rect: [0.5, 0, 1, 1], pivot: [0.75, 0.8], move: (c) => ({ y: -0.6 * Math.max(0, -wave(c.t, 4.8)) }) },
    ],
    sparks: (c) =>
      c.p == null
        ? []
        : [
            { u: 0.08, v: 0.6, dy: -1.6 * c.p, o: bump(c.p), s: 0.8, c: "#9DF2FF", kind: "dot" },
            { u: 0.92, v: 0.55, dy: -1.4 * c.p, o: bump(c.p), s: 0.7, c: "#9DF2FF", kind: "dot" },
          ],
  },
  aura_moon: {
    on: ["sleep"],
    dur: 1.2,
    hold: true,
    move: (c) => ({ y: 0.7 * wave(c.t, 6.4) * (c.sleep ? 0.2 : 1) + (c.p == null ? 0 : 0.5 * ease(c.p)) }),
  },
  aura_aurora: { move: (c) => ({ x: wave(c.t, 6), k: 1.5 * wave(c.t, 6, -0.6) }) },
  aura_ember: {
    sparks: (c) =>
      some([
        drift(c.t, 3, 0, 0.08, 0.75, 0.2, -1.4, "#FF9B4A"),
        drift(c.t, 3, 1.5, 0.92, 0.7, -0.2, -1.4, "#FFB86B"),
      ]),
  },
  aura_dew: { sparks: (c) => some([drift(c.t, 4.6, 0, 0.1, 0.45, 0, 1.2, "#9EE7FF", "dot", 0.8, 0.5)]) },
  aura_bloom: {
    sparks: (c) =>
      some([
        drift(c.t, 5.2, 0, 0.05, 0.2, 1, 2.4, "#FFB3C7", "dot", 0.8, 0.8),
        drift(c.t, 5.2, 1.7, 0.95, 0.35, -0.8, 2.2, "#FF9FBF", "dot", 0.7, 0.8),
        drift(c.t, 5.2, 3.4, 0.9, 0.05, 0.6, 2.4, "#FFC9D8", "dot", 0.7, 0.8),
      ]),
  },
  aura_frost: {
    sparks: (c) => {
      const q = cyc(c.t, 6) / 0.4;
      return q < 1 ? [{ u: 0.12 + 0.16 * q, v: 0.1 + 0.16 * q, o: bump(q), s: 1.1, c: "#FFFFFF" }] : [];
    },
  },
  aura_honey: {
    regions: [
      { rect: [0, 0, 0.5, 1], pivot: [0.5, 0.5], move: (c) => ({ r: 3 * wave(c.t, 5.2) }) },
      { rect: [0.5, 0, 1, 1], pivot: [0.5, 0.5], move: (c) => ({ r: -3 * wave(c.t, 5.2) }) },
    ],
    sparks: (c) => some([drift(c.t, 5.2, 0, 0.94, 0.5, 0, 1.2, "#F5B731", "dot", 0.7, 0.5)]),
  },
  aura_dusk: {
    regions: [
      { rect: [0, 0, 0.5, 1], pivot: [0.25, 0.5], move: (c) => ({ x: -0.5 * (1 - Math.cos((TAU * c.t) / 6.8)) }) },
      { rect: [0.5, 0, 1, 1], pivot: [0.75, 0.5], move: (c) => ({ x: 0.5 * (1 - Math.cos((TAU * c.t) / 6.8)) }) },
    ],
    sparks: (c) => [{ u: 0.3, v: 0.17, o: 0.25 + 0.5 * Math.max(0, wave(c.t, 6.8)), s: 1.4, c: "#FFD86B", kind: "glow" }],
  },
  aura_firefly: {
    sparks: (c) =>
      [0, 1, 2].map((i) => ({
        u: [0.08, 0.9, 0.2][i]!,
        v: [0.45, 0.35, 0.85][i]!,
        dx: 0.6 * Math.sin(c.t * (0.7 + i * 0.2) + i),
        dy: 0.5 * Math.cos(c.t * (0.6 + i * 0.15) + i * 2),
        o: 0.2 + 0.6 * Math.max(0, wave(c.t, 5.2, (i * TAU) / 3)),
        s: 1.6,
        c: "#E4FF8A",
        kind: "glow" as const,
      })),
  },
  aura_prism: {
    on: ["cheer"],
    dur: 0.8,
    regions: [
      { rect: [0, 0, 0.5, 1], pivot: [0.1, 0.45], move: (c) => ({ r: 3 * wave(c.t, 5.4) }) },
      { rect: [0.5, 0, 1, 1], pivot: [0.85, 0.45], move: (c) => ({ r: -3 * wave(c.t, 5.4) }) },
    ],
    sparks: (c) => sweep(c, 0.1, 0.9, 0.9, 0.1, "#FFFFFF", 1.2),
  },
  aura_thunder: {
    on: ["done"],
    dur: 0.9,
    sparks: (c) => {
      const out = some([
        drift(c.t, 5.8, 0, 0.12, 0.5, 0, 1.4, "#6FE3FF", "tick", 0.7, 0.4),
        drift(c.t, 5.8, 1.9, 0.24, 0.48, 0, 1.4, "#6FE3FF", "tick", 0.7, 0.4),
        drift(c.t, 5.8, 3.8, 0.86, 0.5, 0, 1.4, "#6FE3FF", "tick", 0.7, 0.4),
      ]);
      if (c.p != null) out.push({ u: 0.67, v: 0.14, o: bump(c.p), s: 2.4, c: "#FFE45C", kind: "glow" });
      return out;
    },
  },
};

// ------------------------------------------------------------------ triggers

/** The trigger the current action fires, given the action before it. */
export function triggerOf(action: PetAction, prev: PetAction | null, typing: boolean, status: AgentStatus | null = null): Trigger[] {
  const out: Trigger[] = [];
  if (prev === "drag" && action !== "drag") out.push("release");
  switch (action) {
    case "needs-you":
      out.push("need");
      break;
    case "cheer":
    case "pat":
    case "drag":
    case "sleep":
    case "done":
    case "stretch":
      out.push(action);
      break;
    case "type":
      out.push("type");
      break;
    case "agent-work":
      out.push("work");
      if (typing) out.push("type");
      if (status === "reading") out.push("read");
      break;
  }
  return out;
}

/** Reaction progress for one item, or null. */
export function reactionOf(
  m: ItemMotion | undefined,
  triggers: readonly Trigger[],
  at: number,
  select: number | null,
): number | null {
  if (!m?.dur) return null;
  if (select != null && select >= 0 && select < m.dur) return select / m.dur;
  if (!m.on || !triggers.some((t) => m.on!.includes(t))) return null;
  if (at < 0) return null;
  if (at < m.dur) return at / m.dur;
  return m.hold ? 1 : null;
}
