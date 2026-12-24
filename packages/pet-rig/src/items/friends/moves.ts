import type { Fx, Spark } from "../motion";
import type { FriendPose } from "./brain";

/**
 * How each friend moves: a whole-body transform plus one per part, read
 * straight off its FriendPose. Distances are pet units, angles degrees; the
 * friend is drawn facing left, so "forward" is negative x.
 */

export interface Moves {
  root?: Fx;
  /** Turns about this point instead of its feet, 0..1. */
  pivot?: [number, number];
  parts?: Record<string, Fx | undefined>;
  /** Marks at (u, v) of the image. */
  sparks?: Spark[];
  /** Drawn over the friend, in its own frame: a tongue, a beam of light. */
  tongue?: { u: number; v: number; to: [number, number]; fly: [number, number] | null };
  /** Lighthouse beam: angle in degrees and strength 0..1. */
  beam?: { u: number; v: number; turn: number; o: number };
  /** The head shows its back (owl). */
  turned?: boolean;
  /** Ribbons and other cloth: sideways shift at 0..1 down the part, pet units. */
  bends?: Record<string, (q: number) => number>;
}

const TAU = Math.PI * 2;
const { sin, cos, abs, max, min } = Math;
const clamp01 = (n: number) => max(0, min(1, n));
const ease = (p: number) => {
  const q = clamp01(p);
  return q * q * (3 - 2 * q);
};
const bump = (p: number) => (p <= 0 || p >= 1 ? 0 : sin(Math.PI * p));
/** 0..1 through the window [a, b] of p. */
const span = (p: number, a: number, b: number) => clamp01((p - a) / (b - a));
/** Up over [a, b], down over [c, d]. */
const hold = (p: number, a: number, b: number, c: number, d: number) => ease(span(p, a, b)) * (1 - ease(span(p, c, d)));
const wave = (t: number, period: number, phase = 0) => sin((TAU * t) / period + phase);
const cyc = (t: number, period: number, offset = 0) => (((t + offset) % period) + period) % period / period;
/** A quick double flick every so often: ears, noses, antennae. */
const twitch = (t: number, period: number, offset = 0) => {
  const q = cyc(t, period, offset) * period;
  return q < 0.36 ? sin((q / 0.36) * TAU * 2) * (1 - q / 0.36) : 0;
};
const join = (...fx: (Fx | undefined)[]): Fx => {
  const out: Required<Fx> = { x: 0, y: 0, r: 0, sx: 1, sy: 1, k: 0 };
  for (const f of fx) {
    if (!f) continue;
    out.x += f.x ?? 0;
    out.y += f.y ?? 0;
    out.r += f.r ?? 0;
    out.k += f.k ?? 0;
    out.sx *= f.sx ?? 1;
    out.sy *= f.sy ?? 1;
  }
  return out;
};

const puffs = (p: number, n: number, u: number, v: number, c: string, spread = 4): Spark[] =>
  p <= 0 || p >= 1 ? [] : Array.from({ length: n }, (_, i) => ({ u, v, dx: (i % 2 ? 1 : -1) * (3.4 + spread * p * (0.3 + 0.2 * i)), dy: -1.2 * p * (1 + (i % 3)), o: (1 - p) * 0.8, s: 0.7 + p * 0.7, c, kind: "puff" as const }));
const notes = (t: number, u: number, v: number, colors: string[]): Spark[] =>
  colors.map((c, i): Spark => {
    const q = cyc(t, 1.5, (i * 1.5) / colors.length);
    return { u, v, dx: -1 - 3 * q + sin(q * 8 + i), dy: -6 * q, r: 14 * sin(q * 8), o: bump(q) ** 0.6, s: 0.95, c, kind: "note" };
  });
const hearts = ["#FF8FB1", "#FFB3C7"];

type Gait = "step" | "waddle" | "hop" | "slide" | "fly";

/** What every friend shares: breathing, getting about, jumping for joy, curling up. */
function base(f: FriendPose, gait: Gait, amp = 1): Fx {
  const awake = 1 - f.sleepy;
  const breath = wave(f.t, f.sleepy > 0.5 ? 3.6 : 2.4) * (0.014 + 0.02 * f.sleepy);
  const parts: Fx[] = [{ sy: 1 + breath, sx: 1 - breath * 0.6 }];
  const go = f.go * awake;
  if (go > 0.02) {
    const step = f.dist * (gait === "hop" ? 0.16 : gait === "waddle" ? 0.55 : 0.42);
    const s = sin(step * TAU);
    if (gait === "step") parts.push({ y: -abs(s) * 0.7 * go * amp, r: s * 2.4 * go, sy: 1 + 0.03 * abs(s) * go });
    if (gait === "waddle") parts.push({ y: -abs(s) * 0.4 * go, r: s * 10 * go * amp });
    if (gait === "hop") {
      const q = step - Math.floor(step);
      const up = 4 * q * (1 - q);
      parts.push({ y: -up * 3.4 * go * amp, r: (0.5 - q) * -14 * go, sy: 1 + (0.16 * up - 0.14 * max(0, 1 - up * 4)) * go, sx: 1 - (0.08 * up - 0.1 * max(0, 1 - up * 4)) * go });
    }
    if (gait === "slide") parts.push({ sx: 1 + 0.07 * s * go, sy: 1 - 0.035 * s * go });
    if (gait === "fly") parts.push({ r: -f.lean - 5 * go });
  }
  if (f.act === "jump") {
    const q = cyc(f.at, 0.52);
    const up = 4 * q * (1 - q);
    const fade = 1 - ease(span(f.p, 0.8, 1));
    parts.push({ y: -up * 4.2 * amp * fade, sy: 1 + (up > 0.25 ? 0.07 : -0.12) * fade, sx: 1 + (up > 0.25 ? -0.05 : 0.08) * fade, r: sin(Math.floor(f.at / 0.52) * 2.4) * 7 * up * fade });
  }
  if (f.act === "alert") {
    // Hop, hop, wait: look at me!
    const q = cyc(f.at, 1.3) / 0.45;
    if (q < 1) {
      const u = abs(sin(q * TAU));
      parts.push({ y: -u * 2.6 * amp, sy: 1 + 0.05 * u });
    }
  }
  if (f.act === "chase" && f.go < 0.2) parts.push({ y: -0.3 * abs(sin(f.t * 5)) });
  if (f.typing && f.act === "watch") parts.push({ y: -0.25 * abs(wave(f.t, 0.36)) });
  if (f.sleepy > 0.01 && gait !== "fly") parts.push({ sy: 1 - 0.13 * f.sleepy, sx: 1 + 0.06 * f.sleepy });
  return join(...parts);
}

/** Head: tips as it listens, follows the page, droops in sleep. */
function head(f: FriendPose, droop = 9): Fx {
  const awake = 1 - f.sleepy;
  const curious = f.act === "sit" || f.act === "watch" ? sin(f.t * 0.9 + f.seed * 9) * 3.2 + (cyc(f.t, 7, f.seed * 7) < 0.2 ? -8 * bump(cyc(f.t, 7, f.seed * 7) / 0.2) : 0) : 0;
  return { r: curious * awake + f.lookY * 2.2 * awake + droop * -1 * f.sleepy, y: 0.9 * f.sleepy + (f.go > 0.1 ? 0.2 * abs(sin(f.dist * 2.6)) : 0), x: f.lookX * 0.18 * awake };
}
/** A tail that swishes at rest, streams when running, wraps up in sleep. */
const tail = (f: FriendPose, period: number, swing: number, up = -10): Fx => ({
  r: (wave(f.t, f.act === "jump" || f.act === "play" ? period * 0.3 : f.act === "watch" ? period * 0.6 : period) * swing + (f.go > 0.1 ? up * f.go : 0)) * (1 - 0.85 * f.sleepy) + 6 * f.sleepy,
});
const ear = (f: FriendPose, side: 1 | -1, offset: number): Fx => ({ r: side * (twitch(f.t, 5.3, offset + f.seed * 3) * 13 - (f.act === "alert" ? 6 : 0) + 7 * f.sleepy + 6 * (f.act === "chase" ? f.go : 0)) });
/** Feet that paddle in turn. */
const foot = (f: FriendPose, phase: number, swing = 22): Fx => {
  const s = sin(f.dist * 2.64 + phase);
  return { r: s * swing * f.go, y: -max(0, s) * 0.5 * f.go };
};

export const MOVES: Record<string, (f: FriendPose) => Moves> = {
  kitten: (f) => {
    const pounce = f.act === "pounce" || f.act === "play";
    const p = f.act === "pounce" ? f.p * 0.9 : f.p;
    // Crouch, wiggle, spring, land.
    const crouch = pounce ? hold(p, 0, 0.12, 0.4, 0.48) : 0;
    const leap = pounce ? bump(span(p, 0.45, 0.74)) : 0;
    const land = pounce ? bump(span(p, 0.74, 0.92)) : 0;
    const reach = f.act === "play" ? 5 * hold(p, 0.45, 0.7, 0.84, 1) : 0;
    return {
      root: join(base(f, "step"), { y: -5.4 * leap, x: -reach, sy: 1 - 0.2 * crouch + 0.06 * leap - 0.14 * land, sx: 1 + 0.12 * crouch + 0.08 * leap + 0.08 * land, r: (crouch > 0.5 ? sin(f.t * 26) * 2.6 : 0) - 14 * (span(p, 0.45, 0.6) - span(p, 0.6, 0.74)) * (pounce ? 1 : 0) }),
      parts: {
        tail: join(tail(f, 1.9, 9), { r: pounce ? sin(f.t * 15) * 9 * crouch - 16 * leap : 0 }),
        head: join(head(f), { r: -4 * crouch }),
        earL: ear(f, 1, 0),
        earR: ear(f, -1, 2.1),
        bell: { r: (f.go * 12 + leap * 24) * sin(f.t * 17) + 3 * wave(f.t, 2.2) },
        paw: { y: -abs(sin(f.dist * 1.9)) * 0.6 * f.go - 1.6 * leap - (f.act === "watch" && f.typing ? 0.7 * abs(wave(f.t, 0.5)) : 0), r: -24 * leap },
      },
      sparks: puffs(land > 0 ? span(p, 0.74, 0.95) : 0, 4, 0.4, 0.95, "#D5DEEC"),
    };
  },

  duckling: (f) => {
    const p = f.act === "play" ? f.p : 0;
    // Waddles off, trips flat on its beak, kicks, shakes it off.
    const walk = p > 0 ? bump(span(p, 0, 0.26)) : 0;
    const down = p > 0 ? hold(p, 0.24, 0.32, 0.62, 0.72) : 0;
    const shake = p > 0 ? bump(span(p, 0.74, 0.98)) : 0;
    const strut = f.act === "play" ? sin(f.at * 13) * 12 * walk : 0;
    const kick = down > 0.6 ? sin(f.t * 16) : 0;
    const quack = f.act === "alert" || f.act === "jump" ? abs(sin(f.t * 11)) : cyc(f.t, 6.5, f.seed * 4) < 0.09 && f.sleepy < 0.3 ? abs(sin(f.t * 18)) : 0;
    return {
      root: join(base(f, "waddle"), { x: -2.6 * ease(span(p, 0, 0.3)) * (1 - ease(span(p, 0.8, 1))), r: strut - 74 * down + shake * sin(f.t * 32) * 7, y: -1.2 * bump(span(p, 0.22, 0.34)) - 3.3 * down }),
      parts: {
        head: join(head(f), { r: 14 * down + shake * sin(f.t * 32) * -9 }),
        tuft: { r: 4 * wave(f.t, 1.7) + f.go * 7 * sin(f.dist * 3) + 14 * shake * sin(f.t * 30) },
        beak: { sy: 1 + 0.34 * quack },
        wing: { r: 3 * wave(f.t, 2.4) + (f.act === "jump" || down > 0.5 ? 26 * abs(sin(f.t * 17)) : 0) + 20 * shake * abs(sin(f.t * 24)) + (f.act === "chase" ? 24 * abs(sin(f.t * 20)) * f.go : 0) },
        scarf: { r: 7 * wave(f.t, 1.5) - 16 * f.go },
        footL: { r: foot(f, 0, 26).r! + 30 * kick * down, y: foot(f, 0).y! },
        footR: { r: foot(f, Math.PI, 26).r! - 30 * kick * down, y: foot(f, Math.PI).y! },
      },
      sparks: down > 0.7 ? [0, 1, 2].map((i): Spark => ({ u: 0.1, v: 0.72, dx: 2.2 * cos(f.t * 6 + (i * TAU) / 3), dy: 0.8 * sin(f.t * 6 + (i * TAU) / 3), o: 0.95, s: 0.75, c: "#FFD84A" })) : [],
    };
  },

  owl: (f) => {
    const p = f.act === "play" ? f.p : 0;
    // The head goes all the way round; feathers follow a beat later.
    const a = ease(span(p, 0.12, 0.72)) * TAU;
    const reading = f.status === "reading" && f.act === "watch";
    const page = cyc(f.t, 1.5);
    const flap = f.act === "jump" ? abs(sin(f.t * 15)) : f.act === "chase" ? abs(sin(f.t * 18)) * f.go : f.go * 0.7 * abs(sin(f.dist * 2));
    return {
      root: join(base(f, "hop", 0.6), { sy: 1 - 0.05 * bump(span(p, 0.72, 0.9)) }),
      turned: cos(a) < 0,
      parts: {
        head: join(head(f, 5), { sx: 0.8 + 0.2 * cos(a) ** 2, x: -0.45 * sin(a * 2), r: reading ? (page < 0.85 ? -5 + 10 * page : 5 - 66 * (page - 0.85)) : 0 }),
        wingR: { r: -34 * flap + 2 * wave(f.t, 3) },
        wingL: { r: 34 * flap - 2 * wave(f.t, 3) },
      },
      sparks: p > 0.72 && p < 0.98 ? [{ u: 0.18, v: 0.05, dy: -2 * span(p, 0.72, 1), o: bump(span(p, 0.72, 0.98)), s: 1, c: "#FFD84A" }, { u: 0.8, v: 0.1, dy: -2.4 * span(p, 0.72, 1), o: bump(span(p, 0.75, 0.98)), s: 0.8, c: "#FFD84A" }] : [],
    };
  },

  robot: (f) => {
    const p = f.act === "play" ? f.p : 0;
    const up = bump(span(p, 0.2, 0.72));
    const spin = ease(span(p, 0.22, 0.7)) * TAU;
    // Antenna light: what the agent is up to, at a glance (never a fast strobe).
    const mood = f.act === "alert" ? "#FF5C6C" : f.act === "jump" ? "#5CFFB0" : f.status ? "#4FD8FF" : "#4FD8FF";
    const rate = f.act === "alert" ? 0.55 : f.status ? 0.9 : 2.4;
    const glow = 0.25 + 0.75 * max(0, wave(f.t, rate));
    const talk = f.act === "jump" || f.act === "alert" ? abs(sin(f.t * 12)) : 0;
    return {
      root: join(base(f, "step"), { y: -4.6 * up - (f.status ? 0.15 * abs(wave(f.t, 0.4)) : 0), sx: p > 0 ? (abs(cos(spin)) < 0.2 ? 0.2 : abs(cos(spin))) : 1, sy: 1 - 0.1 * bump(span(p, 0.72, 0.88)) }),
      parts: {
        antenna: { r: 5 * wave(f.t, 1.9) + 9 * twitch(f.t, 4.1) - 10 * f.go + 8 * f.sleepy },
        dish: { sx: 0.8 + 0.2 * cos(f.t * (f.status ? 5 : 1.6)), r: 5 * wave(f.t, 2.3) },
        mouth: { sy: 1 + 1.1 * talk, sx: 1 - 0.2 * talk },
        legL: foot(f, 0, 16),
        legM: foot(f, Math.PI, 16),
        legR: foot(f, 0, -16),
      },
      sparks: [
        { u: 0.79, v: 0.1, o: glow * (1 - 0.8 * f.sleepy), s: 2.4, c: mood, kind: "glow" },
        ...(up > 0 ? [0, 1, 2, 3].map((i): Spark => { const q = cyc(f.t, 0.4, i * 0.1); return { u: 0.3 + 0.13 * i, v: 0.94, dy: 3.4 * q, o: up * (1 - q), s: 0.9 * (1 - 0.4 * q), c: i % 2 ? "#4FD8FF" : "#FFFFFF", kind: "dot" }; }) : []),
      ],
    };
  },

  parrot: (f) => {
    const dance = f.act === "play" || f.act === "jump";
    // Bobs to a beat, and pecks along with whoever is typing.
    const b = cyc(f.t, 0.5);
    const bop = dance ? (1 - b) ** 2 : 0;
    const side = Math.floor(f.t / 0.5) % 2 ? 1 : -1;
    const peck = f.typing && f.act !== "sleep" ? max(0, wave(f.t, 0.3)) : 0;
    const flap = f.act === "chase" ? abs(sin(f.t * 19)) * f.go : f.act === "jump" ? abs(sin(f.t * 14)) : f.go * abs(sin(f.dist * 2.4)) * 0.6;
    const talk = dance ? bop : peck;
    return {
      root: join(base(f, "hop", 0.55), { r: dance ? side * 5 * (1 - (1 - min(1, b * 3)) ** 2) : 0, sy: 1 - 0.06 * bop, sx: 1 + 0.03 * bop }),
      parts: {
        head: join(head(f), { y: 0.9 * bop + 0.6 * peck, r: dance ? -side * 9 : -7 * peck }),
        crest: { r: 5 * wave(f.t, 2.2) + (dance ? 16 * bop : 0) + (f.act === "alert" ? 14 : 0) - 9 * f.sleepy },
        beak: { sy: 1 + 0.16 * talk, r: -5 * talk },
        wingR: { r: -38 * flap - (dance ? 14 * bop : 0) + 2 * wave(f.t, 2.8) },
        wingL: { r: 32 * flap + (dance ? 14 * bop : 0) },
        tail: tail(f, 2.6, 5, 8),
      },
      sparks: f.act === "play" ? notes(f.t, 0.35, 0.1, ["#FF7A6B", "#43B9A6", "#FFC23D"]) : [],
    };
  },

  frog: (f) => {
    const p = f.act === "play" ? f.p : 0;
    // A fly buzzes by. Bad idea.
    const flying = f.act === "play" && p < 0.62;
    const fly: [number, number] = [-3.6 + 1.6 * sin(f.at * 5.2), -5.2 + 1.3 * cos(f.at * 7.4)];
    const shot = p > 0.5 && p < 0.72 ? bump(span(p, 0.5, 0.72)) : 0;
    const gulp = bump(span(p, 0.74, 0.96));
    const croak = f.act === "alert" || f.act === "jump" ? abs(sin(f.t * 7)) : cyc(f.t, 4.4) < 0.24 && f.sleepy < 0.4 ? abs(sin((cyc(f.t, 4.4) / 0.24) * TAU)) : 0;
    return {
      root: join(base(f, "hop", 1.5), { r: -4 * hold(p, 0.05, 0.2, 0.5, 0.6), sy: 1 - 0.1 * gulp + 0.04 * shot, sx: 1 + 0.06 * gulp }),
      parts: {
        throat: { sx: 1 + 0.14 * croak, sy: 1 + 0.2 * croak + 0.14 * gulp, y: 0.2 * croak },
        legR: { r: 2 * wave(f.t, 3) - 16 * f.go * max(0, sin(f.dist * 0.16 * TAU)) },
      },
      ...(f.act === "play" ? { tongue: { u: 0.28, v: 0.36, to: [fly[0] * shot, fly[1] * shot] as [number, number], fly: flying || shot > 0 ? (p < 0.61 ? fly : ([fly[0] * shot, fly[1] * shot] as [number, number])) : null } } : {}),
      sparks: gulp > 0 ? [{ u: 0.28, v: 0.02, dy: -2 * span(p, 0.74, 0.96), o: gulp, s: 0.9, c: "#FFD84A" }] : [],
    };
  },

  friend_moth: (f) => {
    // Slow and wide at rest, a blur when it goes somewhere.
    const speed = f.sleepy > 0.5 ? 3.8 : f.go > 0.3 || f.act === "jump" ? 0.26 : 1.3;
    const w = 0.5 + 0.5 * wave(f.t, speed);
    const depth = (f.go > 0.3 ? 0.55 : 0.34) * (1 - 0.4 * f.sleepy);
    return {
      root: join(base(f, "fly"), { y: 0.9 * wave(f.t, 3.1) * (1 - f.sleepy) }),
      pivot: [0.45, 0.55],
      parts: {
        wingU: { sx: 1 - depth * w, r: -13 * w },
        wingD: { sx: 1 - depth * 0.8 * w, r: 9 * w },
        antL: { r: 6 * wave(f.t, 1.7) + 8 * twitch(f.t, 4.7) },
        antR: { r: 6 * wave(f.t, 1.7, 1) + 8 * twitch(f.t, 4.7, 0.3) },
      },
      sparks: [0, 1, 2, 3].map((i): Spark => { const q = cyc(f.t, 1.8, i * 0.45); return { u: 0.72 + 0.08 * (i % 2), v: 0.55, dx: 1.5 * sin(i * 2) + f.go * 4 * q, dy: 5 * q, r: q * 200, o: bump(q) * (0.35 + 0.6 * f.go) * (1 - f.sleepy), s: 0.5, c: i % 2 ? "#E9C8FF" : "#FFE9B8" }; }),
    };
  },

  friend_snail: (f) => {
    const p = f.act === "play" ? f.p : 0;
    const boil = f.act === "jump" ? 1 : hold(p, 0.05, 0.3, 0.8, 1);
    const hide = f.act === "chase" ? 1 : 0;
    const steam = boil > 0 ? 6 : 3;
    return {
      root: join(base(f, "slide"), { x: boil > 0.5 ? sin(f.t * 34) * 0.12 : 0 }),
      parts: {
        shell: { r: 1.6 * wave(f.t, 2.8) + 3 * f.go * sin(f.dist * 2) + boil * sin(f.t * 28) * 1.6 },
        // The lid rattles, then pops on a whistle.
        lid: { y: -boil * (0.35 + 0.9 * abs(sin(f.t * 17))), r: boil * sin(f.t * 23) * 7 },
        stalkL: { sy: 1 - 0.42 * max(hide, f.sleepy) + 0.05 * wave(f.t, 2), r: 6 * wave(f.t, 2.6) - 10 * f.lookX },
        stalkR: { sy: 1 - 0.42 * max(hide, f.sleepy) + 0.05 * wave(f.t, 2, 1.5), r: 6 * wave(f.t, 2.6, 1.2) - 10 * f.lookX },
      },
      sparks: [
        ...Array.from({ length: steam }, (_, i): Spark => { const n = boil > 0 ? 0.9 : 2.6; const q = cyc(f.t, n, (i * n) / steam); return { u: 0.55, v: 0.03, dx: sin(q * 5 + i) * (0.5 + q) + (boil > 0 ? (i % 2 ? 1.6 : -1.6) * q : 0), dy: -(boil > 0 ? 7.5 : 4) * q, o: bump(q) * (0.5 + 0.4 * boil) * (1 - 0.7 * f.sleepy), s: 0.6 + (0.5 + boil * 0.7) * q, c: "#DCE6F2", kind: "puff" }; }),
        ...(boil > 0.6 ? notes(f.t, 0.6, 0.02, ["#7BA05B", "#F2B64C"]) : []),
      ],
    };
  },

  friend_fox: (f) => {
    const p = f.act === "play" ? f.p : 0;
    const bow = hold(p, 0.05, 0.2, 0.55, 0.66);
    const spring = bump(span(p, 0.66, 0.92));
    const pounce = f.act === "pounce" ? f.p : 0;
    const crouch = hold(pounce, 0, 0.15, 0.4, 0.5);
    const leap = bump(span(pounce, 0.46, 0.76));
    // Candle light: gutters when it runs, burns low in sleep, brighter after dark.
    const hour = new Date().getHours();
    const dark = hour >= 19 || hour < 6 ? 1 : 0;
    const low = 1 - 0.5 * f.sleepy;
    const lick = 0.5 * wave(f.t, 0.31) + 0.35 * wave(f.t, 0.19, 1) + 0.4 * wave(f.t, 0.83, 2);
    return {
      root: join(base(f, "step"), { r: -9 * bow, sy: 1 - 0.05 * bow - 0.16 * crouch, y: -4 * spring - 5 * leap, sx: 1 + 0.06 * leap }),
      parts: {
        head: join(head(f), { y: 1.1 * bow, r: 7 * bow + (bow > 0.8 ? sin(f.t * 9) * 4 : 0) }),
        tail: join(tail(f, 2.4, 6, -8), { r: (bow > 0.3 || f.act === "jump" ? sin(f.t * 14) * 11 : 0) + (crouch > 0.5 ? sin(f.t * 16) * 6 : 0) }),
        earL: ear(f, 1, 0.8),
        earR: ear(f, -1, 3),
        flame: { sy: low * (1 + 0.13 * lick + 0.22 * dark), sx: low * (1 - 0.07 * lick), r: 5 * wave(f.t, 0.7) + 26 * f.go },
      },
      sparks: [
        { u: 0.37, v: 0.12, o: (0.42 + 0.35 * dark + 0.06 * lick) * low, s: 2.8 + dark * 2.4, c: "#FFB84D", kind: "glow" },
        ...[0, 1].map((i): Spark => { const q = cyc(f.t, 2.2, i * 1.1); return { u: 0.37, v: 0.03, dx: sin(q * 6 + i * 3) * 0.7, dy: -4 * q, o: bump(q) * 0.8 * low, s: 0.45, c: "#FFC65C", kind: "dot" }; }),
      ],
    };
  },

  friend_otter: (f) => {
    const p = f.act === "play" ? f.p : 0;
    const rolls = f.seed > 0.55;
    // Either a full roll, or three throws of the shell.
    const roll = rolls ? ease(span(p, 0.12, 0.6)) : 0;
    const toss = !rolls && p > 0.06 && p < 0.9 ? cyc(p - 0.06, 0.28) : 0;
    const up = 4 * toss * (1 - toss);
    const catchIt = !rolls && p > 0.06 && p < 0.96 ? max(0, 1 - up * 5) : 0;
    return {
      root: rolls && p > 0 ? join(base(f, "step"), { r: -360 * roll, x: -5 * bump(span(p, 0.1, 0.95)), y: -3.4 * bump(span(p, 0.12, 0.6)) }) : join(base(f, "waddle", 0.7), { sy: 1 - 0.05 * catchIt }),
      pivot: rolls && p > 0 ? [0.45, 0.6] : [0.45, 0.95],
      parts: {
        head: join(head(f), { r: up * -7, y: -0.3 * up }),
        shell: { y: -9 * up, r: 360 * toss, x: 0.8 * sin(p * 20) * up },
        tail: tail(f, 1.7, 9, -14),
        footL: { r: 5 * wave(f.t, 1.6) + foot(f, 0, 18).r!, y: foot(f, 0).y! },
        footR: { r: -5 * wave(f.t, 1.6, 0.8) + foot(f, Math.PI, 18).r!, y: foot(f, Math.PI).y! },
      },
      sparks: up > 0.92 ? [{ u: 0.33, v: 0.12, dx: 0, dy: -4, o: 0.9, s: 0.9, c: "#FFFFFF" }] : [],
    };
  },

  friend_axolotl: (f) => {
    const p = f.act === "play" ? f.p : 0;
    // One big loop the loop.
    const a = ease(p) * TAU;
    const paddle = f.go > 0.2 || p > 0 ? 0.42 : 1.8;
    const frill = (i: number): Fx => ({ r: wave(f.t, f.go > 0.2 ? 0.7 : 2.2, i * 0.7) * 8 + 9 * f.go * (i < 3 ? -1 : 1) });
    return {
      root: join(base(f, "fly"), p > 0 ? { x: -5 * sin(a), y: -5 * (1 - cos(a)), r: ease(p) * 360 } : { y: 0.8 * wave(f.t, 3.4) * (1 - f.sleepy), r: 2.5 * wave(f.t, 3.4, 0.9) * (1 - f.sleepy) }),
      pivot: [0.45, 0.55],
      parts: {
        head: head(f, 4),
        tail: { r: wave(f.t, paddle, 0.6) * (f.go > 0.2 || p > 0 ? 16 : 7) },
        gillL1: frill(0),
        gillL2: frill(1),
        gillL3: frill(2),
        gillR1: frill(3),
        gillR2: frill(4),
        gillR3: frill(5),
        legL: { r: wave(f.t, paddle) * 14 },
        legF: { r: wave(f.t, paddle, 2) * 14 },
        legB: { r: wave(f.t, paddle, 4) * 14 },
      },
      sparks: [0, 1, 2].map((i): Spark => { const q = cyc(f.t, 2.4, i * 0.8); return { u: 0.12, v: 0.5, dx: -0.8 + sin(q * 9 + i), dy: -6.5 * q, o: bump(q) * 0.85 * (1 - 0.5 * f.sleepy), s: 0.45 + 0.4 * q, c: "#8FE3E6", kind: "ring" }; }),
    };
  },

  friend_puffin: (f) => {
    const p = f.act === "play" ? f.p : 0;
    // Runs, drops on its belly, whooshes along, pops back up.
    const run = p > 0 ? bump(span(p, 0, 0.2)) : 0;
    const flat = hold(p, 0.16, 0.26, 0.7, 0.82);
    const glide = ease(span(p, 0.16, 0.62)) * (1 - ease(span(p, 0.82, 1)));
    const flap = f.act === "jump" || f.act === "chase" ? abs(sin(f.t * 20)) * (f.act === "chase" ? f.go : 1) : 0;
    return {
      root: join(base(f, "waddle"), { x: -7 * glide, r: -78 * flat + 9 * run * sin(f.at * 20), y: -1.6 * bump(span(p, 0.12, 0.28)) - 3 * flat, sy: 1 - 0.06 * bump(span(p, 0.82, 0.96)) }),
      parts: {
        head: join(head(f), { r: 40 * flat }),
        beak: { sy: 1 + 0.14 * (f.act === "alert" || f.act === "jump" ? abs(sin(f.t * 11)) : 0) },
        wing: { r: -30 * flap - 24 * flat + 2 * wave(f.t, 2.6) },
        footL: { r: foot(f, 0).r! + 34 * flat * sin(f.t * 15), y: foot(f, 0).y! },
        footR: { r: foot(f, Math.PI).r! - 34 * flat * sin(f.t * 15), y: foot(f, Math.PI).y! },
      },
      sparks: flat > 0.5 && p < 0.66 ? [0, 1, 2, 3, 4].map((i): Spark => { const q = cyc(f.t, 0.6, i * 0.12); return { u: 0.55, v: 0.95, dx: 1 + 6 * q, dy: -2.4 * bump(q) - (i % 2), o: (1 - q) * 0.95, s: 0.55 + 0.35 * q, c: "#EAF4FF", kind: "puff" }; }) : [],
    };
  },

  friend_jelly: (f) => {
    const p = f.act === "play" ? f.p : 0;
    // Squeeze, shoot up, drift down with its ribbons trailing.
    const beat = p > 0 || f.act === "jump" ? 0.8 : f.sleepy > 0.5 ? 4.6 : 2.7;
    const q = cyc(f.t, beat);
    const squeeze = q < 0.3 ? bump(q / 0.6) : bump(0.5 + (q - 0.3) / 1.4);
    const rise = 4.5 * bump(p);
    const color = p > 0 || f.act === "jump" ? ["#FF9FD0", "#9FD4FF", "#FFE08A", "#B6F0C0"][Math.floor(f.t / 0.8) % 4]! : "#FFB6E6";
    const glow = (0.3 + 0.5 * squeeze) * (1 - 0.4 * f.sleepy);
    const ribbon = (i: number) => (v: number) => 0.95 * v * sin(f.t * (TAU / beat) - v * 3.6 + i * 1.3) + 1.6 * f.go * v * v;
    return {
      root: join(base(f, "fly"), { y: -1.5 * squeeze - rise + 0.6, sx: 1 - 0.1 * squeeze, sy: 1 + 0.09 * squeeze }),
      pivot: [0.5, 0.4],
      bends: { ribbonL: ribbon(0), ribbonM: ribbon(1), ribbonR: ribbon(2) },
      sparks: [
        { u: 0.5, v: 0.4, o: glow, s: 6.4, c: color, kind: "glow" },
        ...(p > 0 || f.act === "jump" ? Array.from({ length: 6 }, (_, i): Spark => { const n = cyc(f.t, 1.4, i * 0.23); return { u: 0.5, v: 0.6, dx: 5 * cos(i * 1.05) * n, dy: 1 + 5 * n, o: bump(n), s: 0.7, c: color }; }) : []),
      ],
    };
  },

  friend_turtle: (f) => {
    const p = f.act === "play" ? f.p : 0;
    const lamp = f.act === "alert" || f.act === "jump" ? 1 : hold(p, 0, 0.15, 0.85, 1);
    const hide = f.act === "chase" ? 0.8 : 0;
    const row = f.go * sin(f.dist * 1.7);
    return {
      root: join(base(f, "slide", 0.8), { r: 2.2 * row }),
      parts: {
        head: join(head(f, 3), { x: 0.9 * max(hide, f.sleepy) - 0.25 * f.go * abs(sin(f.dist * 1.7)) }),
        flipF: { r: 17 * row },
        flipL: { r: -17 * row },
        flipB: { r: -16 * row },
      },
      beam: { u: 0.555, v: 0.255, turn: f.t * (f.act === "alert" ? 170 : 120), o: lamp },
      sparks: [{ u: 0.555, v: 0.255, o: 0.35 + 0.2 * wave(f.t, 2.8) + 0.35 * lamp, s: 2.6, c: "#FFDF7A", kind: "glow" }],
    };
  },

  friend_manta: (f) => {
    const p = f.act === "play" ? f.p : 0;
    const busy = f.go > 0.3 || f.act === "jump";
    const w = wave(f.t, busy ? 1.1 : 2.8);
    // Paper wings: they fold in towards the body, and flick open.
    const fold = f.act === "jump" ? 0.5 + 0.5 * abs(sin(f.at * 5)) : 0.6 * f.sleepy + (p > 0 ? 0.5 * bump(span(p, 0.4, 0.6)) : 0);
    const wing = (side: 1 | -1): Fx => ({ sx: 1 - 0.18 * (0.5 + 0.5 * w) - 0.5 * fold, r: side * (busy ? 11 : 6) * w, k: side * 5 * w });
    return {
      root: join(base(f, "fly"), { y: 1 * wave(f.t, 2.8, 1.2) * (1 - f.sleepy), sy: 1 + 0.04 * w, r: 3 * wave(f.t, 5.6) }),
      pivot: [0.5, 0.6],
      parts: { wingL: wing(1), wingR: wing(-1), tail: { r: 9 * wave(f.t, 2.2, 0.8) - 8 * f.go } },
      sparks: f.go > 0.3 ? [0, 1, 2, 3].map((i): Spark => { const q = cyc(f.t, 0.9, i * 0.22); return { u: 0.5, v: 0.9, dx: (i - 1.5) * 1.6 + 4 * q, dy: 2 + 2 * q, o: bump(q) * 0.8, s: 0.6, c: i % 2 ? "#B9C8FF" : "#FFE0B0" }; }) : [],
    };
  },

  friend_firefly: (f) => {
    const buzz = sin(f.t * 41);
    // Blinks in little phrases: short, short, long. A calm steady glow in sleep.
    const phrase = cyc(f.t, 3.2) * 3.2;
    const on = phrase < 0.3 || (phrase > 0.65 && phrase < 0.95) || (phrase > 1.3 && phrase < 2.3) ? 1 : 0.22;
    const lit = f.act === "jump" ? 1 : on * (1 - f.sleepy) + 0.35 * f.sleepy;
    // Writes a heart in the air when the work is done.
    const heart: Spark[] = f.act === "jump" ? Array.from({ length: 16 }, (_, i) => {
      const a = (i / 16) * TAU;
      return { u: 0.5, v: -0.35, dx: 4.4 * sin(a) ** 3, dy: -(3.6 * cos(a) - 1.4 * cos(2 * a) - 0.55 * cos(3 * a)) * 1, o: clamp01(f.at * 3 - i * 0.12) * (1 - ease(span(f.p, 0.8, 1))), s: 0.95, c: i % 2 ? hearts[0]! : "#FFD36B", kind: "dot" as const };
    }) : [];
    return {
      root: join(base(f, "fly"), { y: 0.7 * wave(f.t, 1.9) * (1 - f.sleepy), x: 0.5 * wave(f.t, 2.7) * (1 - f.sleepy) }),
      pivot: [0.45, 0.55],
      parts: {
        wingR: { r: (1 - f.sleepy) * 9 * buzz - 4, sy: 1 - 0.25 * (1 - f.sleepy) * (0.5 + 0.5 * buzz) },
        wingR2: { r: (1 - f.sleepy) * -9 * buzz },
        wingL: { r: (1 - f.sleepy) * -11 * buzz },
        antL: { r: 7 * wave(f.t, 1.5) + 9 * twitch(f.t, 3.9) },
        antR: { r: 7 * wave(f.t, 1.5, 0.9) + 9 * twitch(f.t, 3.9, 0.2) },
        lamp: { r: 4 * wave(f.t, 1.9), sx: 0.96 + 0.07 * lit, sy: 0.96 + 0.07 * lit },
      },
      sparks: [
        { u: 0.63, v: 0.74, o: 0.95 * lit, s: 4, c: "#FFD54A", kind: "glow" },
        { u: 0.63, v: 0.74, o: 0.6 * lit, s: 7.5, c: "#FFE27A", kind: "glow" },
        ...heart,
      ],
    };
  },
};
