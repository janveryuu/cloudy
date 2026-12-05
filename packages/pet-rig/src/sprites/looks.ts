import type { PetAction, PetKind } from "../types";

/** Every drawable pet look. Agent pets have one look; Classic has five. */
export const LOOKS = ["tangerine", "axolotl", "bunny", "vanilla", "seal", "pup", "turtle", "mouse"] as const;
export type PetLook = (typeof LOOKS)[number];

export const CLASSIC_LOOKS = ["vanilla", "seal", "pup", "turtle", "mouse"] as const;
export type ClassicLook = (typeof CLASSIC_LOOKS)[number];

export const DEFAULT_CLASSIC: ClassicLook = "vanilla";

export const LOOK_NAME: Record<PetLook, string> = {
  tangerine: "Tangerine Bun",
  axolotl: "Comet Axolotl",
  bunny: "Mallow Bunny",
  vanilla: "Vanilla Bun",
  seal: "Pebble Seal",
  pup: "Honey Pup",
  turtle: "Clover Turtle",
  mouse: "Berry Mouse",
};

export function isClassicLook(v: unknown): v is ClassicLook {
  return typeof v === "string" && (CLASSIC_LOOKS as readonly string[]).includes(v);
}

/** Which look a pet wears. Older saves without a Classic pick get Vanilla Bun. */
export function lookFor(kind: PetKind, classic?: string | null): PetLook {
  switch (kind) {
    case "cloudy":
      return "tangerine";
    case "nova":
      return "axolotl";
    case "puff":
      return "bunny";
    default:
      return isClassicLook(classic) ? classic : DEFAULT_CLASSIC;
  }
}

// ------------------------------------------------------------------ motion

/** Everything a pet's body motion reads each frame. */
export interface Motion {
  t: number;
  /** Seconds into the current action. */
  at: number;
  action: PetAction;
  /** 1 normally, smaller with reduced motion. */
  amp: number;
  /** Horizontal drag speed, -1..1 (positive = pulled right). */
  dv: number;
  drag: boolean;
  typing: boolean;
  /** Fast typing burst. */
  burst: boolean;
  /** Being patted or cheering. */
  play: boolean;
  /** 0..1, the idle beat before a nap. */
  bored: number;
  sleep: boolean;
  legs: readonly number[];
  arms: readonly number[];
}

/** Offset (cells), rotation (degrees) and scale about the part's pivot. */
export interface Xf {
  x?: number;
  y?: number;
  r?: number;
  sx?: number;
  sy?: number;
}

export interface LookRig {
  /** Draw order, back to front. "face" marks where eyes and mouth go. */
  order: string[];
  /** Order while asleep, when a part tucks behind another. */
  sleepOrder?: string[];
  /** Parts drawn inside another part's group so they move with it. */
  parent?: Record<string, string>;
  /** Pivot of each part, in cells. */
  pivots: Record<string, [number, number]>;
  /** Floats instead of standing (swimmers). */
  hover?: boolean;
  /** Parts hidden under a hat. */
  hatHides?: string[];
  /** Top centre of the head and its width, in cells (hats). */
  head: [number, number, number];
  /** Right paw, in cells (held items). */
  hand: [number, number];
  /** Body centre and width, in cells (capes, wings). */
  back: [number, number, number];
  motion(m: Motion): Record<string, Xf>;
}

const { sin, cos, abs, max, min, PI } = Math;
const tap = (v: number | undefined, k: number) => -(v ?? 0) * k;
/** Two quick bounces, then a rest. */
const doubleBounce = (at: number) => (at % 1.2 < 0.7 ? -abs(sin(at * 9)) : 0);
/** A short flick every `every` seconds. */
const flick = (t: number, every: number) => {
  const p = t % every;
  return p < 0.35 ? sin((p / 0.35) * PI) : 0;
};

export const RIGS: Record<PetLook, LookRig> = {
  // Claude: orange bun with a cream curl and four little feet.
  tangerine: {
    order: ["curl", "foot1", "foot2", "foot3", "foot4", "armL", "armR", "body", "face"],
    pivots: {
      curl: [52, 26],
      armL: [10, 50],
      armR: [85, 50],
      foot1: [21, 64],
      foot2: [38, 64],
      foot3: [57, 64],
      foot4: [74, 64],
      root: [47, 72],
    },
    hatHides: ["curl"],
    head: [47, 22, 62],
    hand: [92, 48],
    back: [47, 44, 70],
    motion: (m) => {
      const x: Record<string, Xf> = {};
      // Stretch toward the pull; the curl trails behind.
      const root: Xf = m.drag ? { sx: 1 + abs(m.dv) * 0.12, x: m.dv * 5, r: m.dv * 4 } : {};
      let curl = sin(m.t * 2.4) * 4 * m.amp;
      if (m.drag) curl = -m.dv * 22 + sin(m.t * 9) * 4 * m.amp;
      if (m.play) {
        root.y = doubleBounce(m.at) * 9 * m.amp;
        curl = sin(m.at * 18) * 10 * m.amp;
      }
      if (m.bored) {
        // Puffs its cheeks.
        const puff = m.bored * (0.5 + 0.5 * sin(m.t * 1.8));
        root.sx = 1 + puff * 0.07;
        root.sy = 1 - puff * 0.02;
      }
      if (m.sleep) {
        // Squashes flat, then breathes.
        const settle = min(1, m.at * 1.5);
        root.sy = 1 - 0.12 * settle + sin(m.t * 1.3) * 0.025 * m.amp;
        root.sx = 1 + 0.08 * settle;
        curl = 14 * settle;
      }
      x.root = root;
      x.curl = { r: curl };
      ["foot1", "foot2", "foot3", "foot4"].forEach((f, i) => (x[f] = { y: tap(m.legs[i], 4.5) }));
      x.armL = { y: tap(m.arms[0], 7), r: -(m.arms[0] ?? 0) * 20 };
      x.armR = { y: tap(m.arms[1], 7), r: (m.arms[1] ?? 0) * 20 };
      return x;
    },
  },

  // Gemini / Antigravity: purple axolotl with coral gills and a comet tail.
  axolotl: {
    order: ["tail", "gillL", "gillR", "body", "pawL", "pawR", "face"],
    pivots: {
      gillL: [21, 30],
      gillR: [83, 30],
      tail: [78, 66],
      pawL: [33, 53],
      pawR: [67, 53],
      root: [51, 77],
    },
    hover: true,
    head: [51, 10, 60],
    hand: [76, 58],
    back: [51, 40, 62],
    motion: (m) => {
      const x: Record<string, Xf> = {};
      const root: Xf = {};
      let sway = sin(m.t * 2) * 5 * m.amp;
      let gl = sway;
      let gr = -sway;
      let tail = sin(m.t * 2.5) * 6 * m.amp;
      let gs = 1;
      if (m.drag) {
        // Swims toward the drag: tail strokes, gills sway against each other.
        root.x = m.dv * 6;
        root.r = m.dv * 6;
        tail = sin(m.t * 14) * 20 * m.amp - m.dv * 10;
        sway = sin(m.t * 10) * 9 * m.amp;
        gl = -m.dv * 14 + sway;
        gr = -m.dv * 14 - sway;
      }
      if (m.typing) {
        x.pawL = { y: tap(m.arms[0], 4), r: -(m.arms[0] ?? 0) * 18 };
        x.pawR = { y: tap(m.arms[1], 4), r: (m.arms[1] ?? 0) * 18 };
      }
      if (m.play) {
        // A quick swimming loop.
        root.x = cos(m.at * 5) * 8 * m.amp;
        root.y = sin(m.at * 5) * 5 * m.amp;
        tail = sin(m.t * 16) * 18 * m.amp;
      }
      if (m.bored) {
        root.y = 6 * m.bored;
        gr = -sway - flick(m.t, 2.2) * 28 * m.amp;
      }
      if (m.sleep) {
        tail = -26;
        gs = 1 + sin(m.t * 1.6) * 0.07 * m.amp;
        gl = 4;
        gr = -4;
        root.y = 4;
      }
      x.root = root;
      x.gillL = { r: gl, sx: gs, sy: gs };
      x.gillR = { r: gr, sx: gs, sy: gs };
      x.tail = { r: tail, sx: m.sleep ? 0.88 : 1 };
      return x;
    },
  },

  // Codex: sky-blue bunny with long floppy ears.
  bunny: {
    order: ["footL", "footR", "body", "earL", "earR", "pawL", "pawR", "face"],
    pivots: {
      earL: [22, 12],
      earR: [75, 6],
      pawL: [35, 53],
      pawR: [70, 53],
      footL: [34, 73],
      footR: [72, 73],
      root: [51, 82],
    },
    head: [51, 3, 62],
    hand: [78, 60],
    back: [51, 45, 62],
    motion: (m) => {
      const x: Record<string, Xf> = {};
      const root: Xf = {};
      let el = sin(m.t * 1.7) * 2 * m.amp;
      let er = -sin(m.t * 1.7 + 1) * 2 * m.amp;
      if (m.drag) {
        // Feet tucked, ears flop out behind.
        el = -m.dv * 22 + 14 + sin(m.t * 12) * 4 * m.amp;
        er = -m.dv * 22 - 10 + sin(m.t * 12 + 1) * 4 * m.amp;
        x.footL = { y: -5 };
        x.footR = { y: -5 };
      }
      if (m.typing) {
        x.pawL = { y: tap(m.arms[0], 5) };
        x.pawR = { y: tap(m.arms[1], 5) };
        if (m.burst) {
          el += sin(m.t * 32) * 6 * m.amp;
          er += sin(m.t * 32 + 2) * 6 * m.amp;
        }
      }
      if (m.play) {
        // Sideways hop with an ear flop.
        root.x = sin(m.at * 6) * 8 * m.amp;
        root.y = -abs(sin(m.at * 6)) * 8 * m.amp;
        el = sin(m.at * 6 + 1) * 16 * m.amp;
        er = sin(m.at * 6 + 1) * 16 * m.amp;
      }
      if (m.bored) {
        er -= 16 * m.bored; // one ear perks
        x.mouth = { x: sin(m.t * 22) * 0.8 * m.bored }; // nose wiggle
      }
      if (m.sleep) {
        // Ears fold in toward the tucked paws.
        el = -16;
        er = 24;
        x.pawL = { y: -2 };
        x.pawR = { y: -2 };
      }
      x.root = root;
      x.earL = { r: el };
      x.earR = { r: er };
      return x;
    },
  },

  // Classic: soft vanilla bun with mittens and a folded top.
  vanilla: {
    order: ["footL", "footR", "body", "fold", "mittenL", "mittenR", "face"],
    pivots: {
      fold: [62, 24],
      mittenL: [12, 50],
      mittenR: [84, 50],
      footL: [27, 68],
      footR: [68, 68],
      root: [47, 76],
    },
    head: [47, 6, 52],
    hand: [92, 55],
    back: [47, 42, 66],
    motion: (m) => {
      const x: Record<string, Xf> = {};
      const root: Xf = {};
      let ml = 0;
      let mr = 0;
      if (m.drag) root.r = sin(m.t * 7) * 3 * m.amp; // soft wobble on top of the tilt
      if (m.typing) {
        // Slow mitten pats.
        ml = -max(0, sin(m.t * 4.5)) * 5;
        mr = -max(0, sin(m.t * 4.5 + PI)) * 5;
      }
      if (m.play) {
        root.r = sin(m.at * 10) * 5 * m.amp;
        root.sy = 1.04;
        x.face = { y: -2 }; // cheek lift
      }
      if (m.bored) {
        root.y = 3 * m.bored;
        ml = mr = -4 * m.bored;
        x.face = { y: 1.5 * m.bored };
      }
      if (m.sleep) {
        root.r = 8 * min(1, m.at);
        root.y = 2;
        root.sy = 1 + sin(m.t * 1.1) * 0.025 * m.amp;
      }
      x.root = root;
      x.mittenL = { y: ml + tap(m.arms[0], m.typing ? 0 : 5) };
      x.mittenR = { y: mr + tap(m.arms[1], m.typing ? 0 : 5) };
      x.fold = { r: sin(m.t * 1.5) * 2 * m.amp };
      x.footL = { y: tap(m.legs[0], 3) };
      x.footR = { y: tap(m.legs[1], 3) };
      return x;
    },
  },

  // Classic: round grey-blue seal lying on its belly.
  seal: {
    order: ["tail", "body", "face", "flipL", "flipR"],
    pivots: {
      tail: [80, 40],
      flipL: [16, 46],
      flipR: [60, 46],
      root: [39, 59],
    },
    head: [39, 1, 56],
    hand: [76, 46],
    back: [39, 30, 70],
    motion: (m) => {
      const x: Record<string, Xf> = {};
      const root: Xf = {};
      let fl = 0;
      let fr = 0;
      let tail = sin(m.t * 2) * 5 * m.amp;
      if (m.drag) {
        // Rolls a little and paddles.
        root.r = m.dv * 10;
        fl = sin(m.t * 12) * 22 * m.amp;
        fr = sin(m.t * 12 + PI) * 22 * m.amp;
      }
      if (m.typing) {
        fl = -max(m.arms[0] ?? 0, m.arms[1] ?? 0) * 28; // one taps, the other braces
        fr = 6;
      }
      if (m.play) {
        const clap = abs(sin(m.at * 10)) * 26 * m.amp;
        fl = clap;
        fr = -clap;
        tail = sin(m.at * 14) * 20 * m.amp;
      }
      if (m.bored) {
        x.face = { y: 2 * m.bored };
        root.y = 2 * m.bored;
        tail += flick(m.t, 2.4) * 26 * m.amp;
      }
      if (m.sleep) {
        // Nose tucked under a flipper.
        fr = -48;
        x.flipR = { r: fr, x: -4, y: -3 };
        x.face = { y: 2 };
      }
      x.root = root;
      x.flipL = { r: fl };
      if (!m.sleep) x.flipR = { r: fr };
      x.tail = { r: tail };
      return x;
    },
  },

  // Classic: honey pup sitting with its tail curled up.
  pup: {
    order: ["tail", "body", "head", "earL", "earR", "face", "pawL", "pawR"],
    parent: { earL: "head", earR: "head", face: "head" },
    pivots: {
      head: [47, 72],
      earL: [24, 20],
      earR: [71, 20],
      tail: [86, 102],
      pawL: [34, 90],
      pawR: [61, 90],
      root: [47, 115],
    },
    head: [47, 10, 64],
    hand: [76, 92],
    back: [47, 80, 60],
    motion: (m) => {
      const x: Record<string, Xf> = {};
      const root: Xf = {};
      const head: Xf = {};
      let tail = sin(m.t * 3) * 6 * m.amp;
      let el = 0;
      let er = 0;
      if (m.drag) {
        // Paws lift and the tail follows the pull.
        x.pawL = { y: -6 };
        x.pawR = { y: -6 };
        tail = -m.dv * 28 + sin(m.t * 10) * 5 * m.amp;
        el = -m.dv * 10;
        er = -m.dv * 10;
      }
      if (m.typing) {
        x.pawL = { y: tap(m.arms[0], 5) };
        x.pawR = { y: tap(m.arms[1], 5) };
        tail = sin(m.t * 14) * 14 * m.amp;
      }
      if (m.play) {
        // Play bow with a wide wag.
        const bow = min(1, m.at * 3);
        head.y = 7 * bow;
        root.r = -3 * bow;
        x.pawL = { y: 3 * bow, x: -2 * bow };
        x.pawR = { y: 3 * bow, x: 2 * bow };
        tail = sin(m.t * 16) * 26 * m.amp - 10;
      }
      if (m.bored) {
        head.r = 10 * m.bored;
        el = -22 * m.bored; // one ear lowers
      }
      if (m.sleep) {
        // Curls around its tail.
        head.y = 6;
        head.r = -8;
        tail = -46;
        root.sy = 0.94 + sin(m.t * 1.2) * 0.02 * m.amp;
        el = -10;
        er = 10;
      }
      x.root = root;
      x.head = head;
      x.tail = { r: tail };
      x.earL = { r: el };
      x.earR = { r: er };
      return x;
    },
  },

  // Classic: clover-green turtle with a leafy shell.
  turtle: {
    order: ["legB", "tail", "shell", "body", "legFL", "legFR", "head", "face"],
    // Asleep the head (and neck) tuck behind the shell.
    sleepOrder: ["legB", "tail", "head", "face", "shell", "legFL", "legFR"],
    parent: { face: "head" },
    pivots: {
      head: [28, 46],
      shell: [64, 50],
      tail: [77, 46],
      legFL: [15, 48],
      legFR: [46, 51],
      legB: [64, 53],
      root: [40, 65],
    },
    head: [27, 1, 46],
    hand: [53, 54],
    back: [64, 32, 34],
    motion: (m) => {
      const x: Record<string, Xf> = {};
      const head: Xf = {};
      let fl = 0;
      let fr = 0;
      if (m.drag) {
        // Head partway in, paddling.
        head.x = 5;
        head.y = 2;
        head.sx = head.sy = 0.92;
        fl = sin(m.t * 10) * 20 * m.amp;
        fr = sin(m.t * 10 + PI) * 20 * m.amp;
        x.legB = { r: sin(m.t * 10 + 1) * 16 * m.amp };
      }
      if (m.typing) {
        // Deliberate alternating taps.
        x.legFL = { y: -max(0, sin(m.t * 5)) * 4 };
        x.legFR = { y: -max(0, sin(m.t * 5 + PI)) * 4 };
      }
      if (m.play) head.y = -abs(sin(m.at * 6)) * 5 * m.amp; // peeks out with a bob
      if (m.bored) {
        // Stretches its neck: the neck rises with the head.
        head.y = -3 * m.bored;
        head.x = -2 * m.bored;
        x.body = { y: -1.5 * m.bored, x: -1 * m.bored, sy: 1 + 0.15 * m.bored };
      }
      if (m.sleep) {
        // Tucks into its shell.
        const tuck = min(1, m.at * 1.2);
        head.x = 26 * tuck;
        head.y = 6 * tuck;
        head.sx = head.sy = 1 - 0.45 * tuck;
        x.legFL = { y: -4 * tuck, x: 3 * tuck };
        x.legFR = { y: -4 * tuck };
        x.shell = { sy: 1 + sin(m.t * 1.1) * 0.02 * m.amp };
      }
      x.head = head;
      if (!m.typing && !m.sleep) {
        x.legFL = { r: fl };
        x.legFR = { r: fr };
      }
      x.tail = { r: sin(m.t * 2.2) * 6 * m.amp };
      return x;
    },
  },

  // Classic: berry-pink mouse with big round ears.
  mouse: {
    order: ["tail", "footL", "footR", "earL", "earR", "body", "armL", "armR", "face"],
    sleepOrder: ["footL", "footR", "earL", "earR", "body", "armL", "armR", "face", "tail"],
    pivots: {
      earL: [36, 34],
      earR: [76, 34],
      tail: [92, 102],
      armL: [44, 80],
      armR: [66, 80],
      footL: [37, 104],
      footR: [73, 104],
      root: [55, 117],
    },
    head: [55, 18, 60],
    hand: [76, 86],
    back: [55, 86, 56],
    motion: (m) => {
      const x: Record<string, Xf> = {};
      const root: Xf = {};
      let el = 0;
      let er = 0;
      let tail = sin(m.t * 2.2) * 6 * m.amp;
      if (m.drag) {
        // Ears bend back, tail follows.
        el = -m.dv * 18 - 10;
        er = -m.dv * 18 + 10;
        tail = -m.dv * 30 + sin(m.t * 9) * 5 * m.amp;
      }
      if (m.typing) {
        x.footL = { y: tap(m.legs[0], 4) };
        x.footR = { y: tap(m.legs[1], 4) };
        if (m.burst) {
          el += sin(m.t * 30) * 7 * m.amp;
          er += sin(m.t * 30 + 1.5) * 7 * m.amp;
        }
      }
      if (m.play) {
        // Tiny scamper, nose twitch.
        root.x = sin(m.at * 22) * 2.5 * m.amp;
        root.y = -abs(sin(m.at * 11)) * 3 * m.amp;
        x.mouth = { y: sin(m.t * 26) * 0.6 };
      }
      if (m.bored) {
        // Rubs its cheeks, looks around.
        const rub = sin(m.t * 8) * 2 * m.amp;
        x.armL = { y: -14 * m.bored + rub, x: -3 * m.bored };
        x.armR = { y: -14 * m.bored - rub, x: 3 * m.bored };
        x.eyes = { x: sin(m.t * 1.3) * 2.5 * m.bored };
      }
      if (m.sleep) {
        // Wraps its tail over its paws.
        tail = -78;
        x.armL = { y: 3 };
        x.armR = { y: 3 };
      }
      x.root = root;
      x.earL = { r: el };
      x.earR = { r: er };
      x.tail = { r: tail };
      return x;
    },
  },
};
