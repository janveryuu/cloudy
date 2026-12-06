import type { PetAction } from "../types";

/**
 * Store item motion, one entry per catalog id (see assets/store/premium/README.md).
 * The art is static; motion is whole-sprite transforms, a few clipped regions
 * (wing halves, a bell, a cape hem) and small sparks drawn on top.
 * Distances are pet units, angles degrees, times seconds.
 */

export type Trigger = "cheer" | "pat" | "drag" | "release" | "type" | "work" | "sleep" | "done" | "stretch";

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
  kind?: "star" | "dot" | "tick" | "glow";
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

// ------------------------------------------------------------------ table

export const MOTIONS: Record<string, ItemMotion> = {
  // ---- head
  party_hat: { on: ["cheer"], dur: 0.42, move: (c) => r(c, (p) => ({ r: tip(p, 7, 2) })) },
  beanie: { on: ["pat"], dur: 0.42, move: (c) => r(c, (p) => ({ sy: 1 - 0.05 * bump(p), sx: 1 + 0.02 * bump(p) })) },
  flower_crown: {
    on: ["pat"],
    dur: 0.44,
    move: (c) => r(c, (p) => ({ r: 3 * bump(p) })),
    sparks: (c) => (c.p == null ? [] : [{ u: 0.9, v: 0.45, dy: -0.6 * bump(c.p), o: bump(c.p), s: 0.7, c: "#FFB3C7", kind: "dot" }]),
  },
  headphones: { on: ["type"], dur: 0.54, pivot: [0.5, 0.2], move: (c) => r(c, (p) => ({ r: 2 * Math.sin(TAU * 2 * p) * (1 - 0.3 * p) })) },
  crown: {
    on: ["cheer"],
    dur: 0.53,
    move: (c) => r(c, (p) => ({ y: -0.6 * bump(p) })),
    sparks: (c) => flash(c, 0.5, 0.55, "#FF5C8A", 1.3, 0.4, 0.5),
  },
  wizard_hat: {
    on: ["cheer"],
    dur: 0.6,
    move: (c) => add({ r: 2 * wave(c.t, 3.4) }, r(c, (p) => ({ r: 5 * bump(p), k: -4 * damp(p, 1) }))),
  },
  pilot_helmet: { on: ["work"], dur: 0.45, sparks: (c) => sweep(c, 0.28, 0.28, 0.72, 0.24, "#7FF3FF") },
  pirate_hat: {
    on: ["pat"],
    dur: 0.42,
    move: (c) => add(c.dv ? { r: 3 * c.dv } : undefined, r(c, (p) => ({ r: 5 * tip(p, 1) }))),
  },
  ninja_band: {
    on: ["release"],
    dur: 0.38,
    regions: [
      {
        rect: [0.8, 0, 1, 1],
        pivot: [0.8, 0.45],
        move: (c) => ({ r: -6 * Math.abs(c.dv) + (c.p == null ? 0 : -6 * damp(c.p, 1)) }),
      },
    ],
  },
  rainbell_hood: {
    on: ["pat"],
    dur: 0.55,
    regions: [{ rect: [0.43, 0.33, 0.57, 0.5], pivot: [0.5, 0.34], move: (c) => r(c, (p) => ({ r: 6 * damp(p, 2) })) }],
  },
  comet_clip: { on: ["cheer"], dur: 0.42, sparks: (c) => flash(c, 0.36, 0.45, "#9BFFDF", 1.4) },
  tea_garden_bonnet: { on: ["pat"], dur: 0.43, move: (c) => r(c, (p) => ({ r: 3 * bump(p) })) },

  // ---- face
  round_glasses: { on: ["stretch"], dur: 0.58, move: (c) => r(c, (p) => ({ y: 0.6 * hold(p, 0.3, 0.5) })) },
  sunglasses: { on: ["cheer"], dur: 0.45, move: (c) => r(c, (p) => ({ y: 0.5 * hold(p, 0.25, 0.55) })) },
  eyepatch: { on: ["pat"], dur: 0.28, sparks: (c) => flash(c, 0.36, 0.38, "#FFD27A", 1.1, 0.5, 0.9) },
  ninja_mask: { pivot: [0.5, 0], move: (c) => (c.sleep ? undefined : { sy: 1 + 0.02 * wave(c.t, 3.6) }) },
  aurora_visor: { on: ["work"], dur: 0.48, sparks: (c) => sweep(c, 0.12, 0.14, 0.88, 0.14, c.p != null && c.p > 0.5 ? "#D7B8FF" : "#9BFFDF") },
  constellation_freckles: {
    on: ["pat"],
    dur: 0.44,
    sparks: (c) => [...flash(c, 0.1, 0.45, "#FFC58A", 0.9, 0.3, 0.5), ...flash(c, 0.9, 0.45, "#FFC58A", 0.9, 0.7, 0.5)],
  },

  // ---- hands
  coffee: { on: ["cheer"], dur: 0.7, move: (c) => r(c, (p) => ({ y: -1.3 * hold(p, 0.4, 0.6), r: -10 * hold(p, 0.4, 0.6) })) },
  wand: {
    on: ["cheer"],
    dur: 0.6,
    move: (c) => r(c, (p) => ({ r: 15 * bump(p) })),
    sparks: (c) => (c.p != null && c.p > 0.55 ? [{ u: 0.7, v: 0.1, o: 1 - (c.p - 0.55) / 0.45, s: 1, c: "#D7B8FF" }] : []),
  },
  lightsword: {
    on: ["cheer"],
    dur: 0.52,
    move: (c) => r(c, (p) => ({ r: 12 * tip(p, 1, 0.15) })),
    sparks: (c) => flash(c, 0.6, 0.3, "#8FF6FF", 1.6, 0.45, 0.6),
  },
  cutlass: { on: ["cheer"], dur: 0.52, move: (c) => r(c, (p) => ({ r: -10 * tip(p, 1) })) },
  shuriken: { on: ["cheer"], dur: 0.6, move: (c) => r(c, (p) => ({ r: 90 * ease(p) })) },
  pocket_lantern: {
    on: ["sleep"],
    dur: 0.75,
    hold: true,
    move: (c) => r(c, (p) => ({ y: 0.8 * ease(p) })),
    sparks: (c) => [{ u: 0.5, v: 0.62, o: c.p == null ? 0.35 : 0.35 - 0.2 * ease(c.p), s: 2.2, c: "#FFC56B", kind: "glow" }],
  },
  cloud_tea: {
    on: ["pat"],
    dur: 0.65,
    move: (c) => r(c, (p) => ({ y: -0.8 * hold(p, 0.3, 0.6) })),
    sparks: (c) => (c.p == null ? [] : [{ u: 0.4, v: 0.05, dx: 0.3 * Math.sin(c.p * 6), dy: -1.4 * c.p, o: bump(c.p) * 0.8, s: 0.8, c: "#FFFFFF", kind: "dot" }]),
  },
  field_notebook: { on: ["work"], dur: 0.5, hold: true, move: (c) => r(c, (p) => ({ r: p < 0.5 ? 8 * ease(p / 0.5) : 8 - 4 * ease((p - 0.5) / 0.5) })) },

  // ---- back
  cape: {
    on: ["release"],
    dur: 0.5,
    regions: [
      { rect: [0, 0, 1, 0.45], pivot: [0.5, 0.45], move: () => undefined },
      {
        rect: [0, 0.45, 1, 1],
        pivot: [0.5, 0.45],
        move: (c) => ({ k: -14 * c.dv + (c.p == null ? 0 : 10 * damp(c.p, 1)), x: -1.2 * c.dv * 0.5 }),
      },
    ],
  },
  wings: {
    on: ["cheer"],
    dur: 0.6,
    regions: [
      { rect: [0, 0, 0.5, 1], pivot: [0.47, 0.6], move: (c) => r(c, (p) => ({ r: -18 * bump(p) })) },
      { rect: [0.5, 0, 1, 1], pivot: [0.53, 0.6], move: (c) => r(c, (p) => ({ r: 18 * bump(p) })) },
    ],
  },
  jetpack: { on: ["cheer"], dur: 0.52, plume: (c) => (c.p == null ? 0 : hold(c.p, 0.3, 0.55)) },
  moth_wings: {
    on: ["pat"],
    dur: 0.72,
    regions: [
      { rect: [0, 0, 0.5, 1], pivot: [0.5, 0.4], move: (c) => r(c, (p) => ({ r: -6 * bump(p) })) },
      { rect: [0.5, 0, 1, 1], pivot: [0.5, 0.4], move: (c) => r(c, (p) => ({ r: 6 * bump(p) })) },
    ],
  },
  weather_satchel: {
    on: ["release"],
    dur: 0.45,
    move: (c) => (c.dv ? { x: -0.8 * c.dv } : undefined),
    regions: [{ rect: [0.78, 0.46, 0.97, 0.82], pivot: [0.86, 0.47], move: (c) => ({ r: -12 * c.dv + (c.p == null ? 0 : 14 * damp(c.p, 1)) }) }],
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
export function triggerOf(action: PetAction, prev: PetAction | null, typing: boolean): Trigger[] {
  const out: Trigger[] = [];
  if (prev === "drag" && action !== "drag") out.push("release");
  switch (action) {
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
