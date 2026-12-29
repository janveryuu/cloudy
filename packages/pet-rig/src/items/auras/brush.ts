import { imageOf, paintGlow, withAlpha } from "../../stage/painter";
import { ITEM_ART } from "../art";

/** What an aura knows about its moment. Distances are pet units. */
export interface AuraFrame {
  /** Seconds. */
  t: number;
  /** A clock that runs faster the harder the pet works. */
  s: number;
  /** 0..1, how hard it works. */
  e: number;
  /** 0..1 through the celebration burst, or null. */
  p: number | null;
  /** Middle of the pet, and the ellipse that clears it. */
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** Where the ground is. */
  ground: number;
}

export interface Aura {
  back: (b: Brush, f: AuraFrame) => void;
  front: (b: Brush, f: AuraFrame) => void;
}

export const TAU = Math.PI * 2;
export const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
export const ease = (p: number) => {
  const q = clamp01(p);
  return q * q * (3 - 2 * q);
};
export const bump = (p: number) => (p <= 0 || p >= 1 ? 0 : Math.sin(Math.PI * p));
export const cyc = (t: number, period: number, offset = 0) => (((t + offset) % period) + period) % period / period;
export const wave = (t: number, period: number, phase = 0) => Math.sin((TAU * t) / period + phase);
/** Steady 0..1 noise for item number k. */
export const rnd = (k: number) => {
  const x = Math.sin(k * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
export const lerp = (a: number, b: number, q: number) => a + (b - a) * q;

/** A canvas with its own way to draw art pixels: same place, fade and size as `Brush.px`, a lot faster. */
interface PixelCanvas {
  artPixel?: (x: number, y: number, c: string, o: number, s: number, tall: number) => void;
}

// EDGE, FLOOR and PX are also in crates/cloudy-stage/src/paint.rs, for art pixels.
/** Lowest line the pet window shows. */
const FLOOR = 16.6;
/** Its sides and top, either way from the middle. */
const EDGE = 36;
/** 1 well inside the window, 0 at its edge: nothing is ever cut off in mid-air. */
export const inside = (x: number, y: number, half: number) => clamp01((Math.min(EDGE - Math.abs(x), EDGE + y, FLOOR - y) - half) / 3);
/** Pixel size the pets are drawn in. */
const PX = 0.54;
const snap = (v: number) => Math.round(v / (PX / 2)) * (PX / 2);

/** Cut-outs of the aura drawings, 0..1: x0, y0, x1, y1. */
const CUTS = {
  goldStar: ["aura_arcane", 0.11, 0.03, 0.33, 0.33],
  comet: ["aura_stars", 0.59, 0.04, 0.89, 0.24],
  blueStar: ["aura_stars", 0.01, 0.42, 0.22, 0.76],
  yellowStar: ["aura_stars", 0.27, 0.03, 0.47, 0.32],
  waveL: ["aura_waves", 0.02, 0.53, 0.3, 0.97],
  waveR: ["aura_waves", 0.7, 0.53, 0.96, 0.97],
  bubble: ["aura_waves", 0.43, 0.02, 0.565, 0.21],
  crescent: ["aura_moon", 0.62, 0.02, 0.86, 0.38],
  cloudL: ["aura_moon", 0.01, 0.64, 0.31, 0.92],
  cloudR: ["aura_moon", 0.7, 0.61, 0.99, 0.94],
  drop: ["aura_dew", 0.42, 0.02, 0.61, 0.37],
  leafL: ["aura_dew", 0.01, 0.58, 0.24, 0.9],
  leafR: ["aura_dew", 0.74, 0.58, 0.98, 0.98],
  petalA: ["aura_bloom", 0.17, 0.08, 0.46, 0.41],
  petalB: ["aura_bloom", 0.66, 0.79, 0.85, 0.95],
  petalC: ["aura_bloom", 0.51, 0.03, 0.68, 0.2],
  berry: ["aura_bloom", 0.02, 0.66, 0.36, 0.97],
  flake: ["aura_frost", 0.07, 0.02, 0.39, 0.47],
  honeyBig: ["aura_honey", 0.15, 0.02, 0.36, 0.33],
  honeyDrop: ["aura_honey", 0.87, 0.46, 0.99, 0.75],
  duskTop: ["aura_dusk", 0.5, 0.02, 0.99, 0.5],
  duskLow: ["aura_dusk", 0.0, 0.58, 0.51, 0.98],
  spark: ["aura_firefly", 0.64, 0.02, 0.82, 0.29],
  shardA: ["aura_prism", 0.01, 0.17, 0.26, 0.72],
  shardB: ["aura_prism", 0.59, 0.02, 0.96, 0.35],
  shardC: ["aura_prism", 0.32, 0.72, 0.82, 0.98],
  stormL: ["aura_thunder", 0.01, 0.04, 0.49, 0.485],
  stormR: ["aura_thunder", 0.57, 0.01, 0.99, 0.475],
} as const satisfies Record<string, readonly [string, number, number, number, number]>;
export type Cut = keyof typeof CUTS;

/** How a beam thins out: share of its length, strength. */
const BEAM = [[0.5, 1], [0.66, 0.7], [0.8, 0.44], [0.91, 0.2], [0.99, 0.08], [1, 0]] as const;

/** Small drawing kit: everything lands on the pets' pixel size. */
export class Brush {
  private readonly fast: boolean;
  constructor(readonly g: CanvasRenderingContext2D) {
    this.fast = "artPixel" in g;
  }

  /** One art pixel, s pixels wide. */
  px(x: number, y: number, c: string, o = 1, s = 1, tall = s): void {
    if (this.fast) return (this.g as PixelCanvas).artPixel!(x, y, c, o, s, tall);
    const a = Math.min(1, o) * inside(x, y, 0);
    if (a <= 0.02) return;
    this.g.globalAlpha = a;
    this.g.fillStyle = c;
    this.g.fillRect(snap(x - (s * PX) / 2), snap(y - (tall * PX) / 2), s * PX, tall * PX);
  }

  /** A four-pointed twinkle. */
  star(x: number, y: number, r: number, c: string, o = 1, core = "#FFFFFF"): void {
    if (o <= 0.02 || r <= 0) return;
    const n = Math.max(1, Math.round(r / PX));
    this.px(x, y, c, o, 1, 2 * n + 1);
    this.px(x, y, c, o, 2 * n + 1, 1);
    if (n > 1) this.px(x, y, c, o, 3, 3);
    this.px(x, y, core, o);
  }

  glow(x: number, y: number, r: number, c: string, o: number): void {
    this.g.globalAlpha = 1;
    // Near the ground a glow spreads into a pool instead of being cut by the window's edge.
    paintGlow(this.g, { x, y, r, ry: Math.min(r, Math.max(2, FLOOR - y)), c, o });
  }

  /** A cut-out, w units wide, turned by `turn` degrees about its middle. */
  art(cut: Cut, x: number, y: number, w: number, o = 1, turn = 0, flip = false, squash = 1): void {
    const [id, u0, v0, u1, v1] = CUTS[cut];
    const img = imageOf(ITEM_ART[id]!.src);
    const a = Math.min(1, o) * inside(x, y, w * 0.4);
    if (!img || a <= 0.02) return;
    const [iw, ih] = [img.naturalWidth, img.naturalHeight];
    const h = (w * ((v1 - v0) * ih)) / ((u1 - u0) * iw);
    const g = this.g;
    g.save();
    g.globalAlpha = a;
    g.translate(x, y);
    if (turn) g.rotate((turn * Math.PI) / 180);
    if (flip || squash !== 1) g.scale(flip ? -squash : squash, 1);
    // Blown up it keeps hard pixels; shrunk it is filtered.
    g.imageSmoothingEnabled = (w * hypotOf(g)) / ((u1 - u0) * iw) < 1.3;
    g.imageSmoothingQuality = "low";
    g.drawImage(img, u0 * iw, v0 * ih, (u1 - u0) * iw, (v1 - v0) * ih, -w / 2, -h / 2, w, h);
    g.restore();
  }

  /** An open line through points. */
  line(points: readonly (readonly [number, number])[], c: string, width: number, o = 1): void {
    if (o <= 0.02 || points.length < 2) return;
    const g = this.g;
    g.globalAlpha = Math.min(1, o);
    g.strokeStyle = c;
    g.lineWidth = width;
    g.lineJoin = "miter";
    g.lineCap = "butt";
    g.beginPath();
    points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
  }

  fill(points: readonly (readonly [number, number])[], c: string, o = 1): void {
    if (o <= 0.02) return;
    const g = this.g;
    g.globalAlpha = Math.min(1, o);
    g.fillStyle = c;
    g.beginPath();
    points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fill();
  }

  /**
   * A wedge of light from (x, y), `open` radians wide, thinning out in steps.
   * It ends at the window's edge at the latest, already faded.
   */
  beam(x: number, y: number, a: number, open: number, reach: number, c: string, o: number, from = 0, squash = 1): void {
    const [ux, uy] = [Math.cos(a), Math.sin(a) * squash];
    const side = ux ? ((ux > 0 ? EDGE : -EDGE) - x) / ux : Infinity;
    const updown = uy ? ((uy > 0 ? FLOOR : -EDGE) - y) / uy : Infinity;
    const end = Math.min(reach, side, updown);
    if (o <= 0.02 || end <= from) return;
    const g = this.g;
    const light = g.createLinearGradient(x + ux * from, y + uy * from, x + ux * end, y + uy * end);
    let at = 0;
    for (const [to, k] of BEAM) {
      light.addColorStop(at, withAlpha(c, k));
      light.addColorStop(to, withAlpha(c, k));
      at = to;
    }
    const edge = (r: number, b: number): [number, number] => [x + r * Math.cos(b), y + r * squash * Math.sin(b)];
    g.globalAlpha = Math.min(1, o);
    g.fillStyle = light;
    g.beginPath();
    // Drawn a little past the end: the light is out by then.
    [edge(from, a - open / 2), edge(end * 1.1, a - open / 2), edge(end * 1.1, a + open / 2), edge(from, a + open / 2)].forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
    g.closePath();
    g.fill();
  }

  /** Part of an ellipse outline. */
  ring(x: number, y: number, rx: number, ry: number, c: string, width: number, o = 1, from = 0, to = TAU, dash?: number[], shift = 0): void {
    if (o <= 0.02 || rx <= 0 || ry <= 0) return;
    const g = this.g;
    g.globalAlpha = Math.min(1, o);
    g.strokeStyle = c;
    g.lineWidth = width;
    if (dash) {
      g.setLineDash(dash);
      g.lineDashOffset = shift;
    }
    g.beginPath();
    // A ring lying on the ground lies flatter rather than leaving the window.
    g.ellipse(x, y, rx, ry < rx ? Math.min(ry, Math.max(0.2, FLOOR - y - width)) : ry, 0, from, to);
    g.stroke();
    if (dash) g.setLineDash([]);
  }

  /** A shaft of light fading upwards; `soft` fades its sides too. */
  shaft(x: number, y: number, w: number, h: number, c: string, o: number, soft = false): void {
    if (o <= 0.02 || h <= 0) return;
    const g = this.g;
    g.globalAlpha = Math.min(1, o);
    g.imageSmoothingEnabled = true;
    g.drawImage(fadeOf(c, soft), x - w / 2, y - h, w, h);
  }
}

/** Canvas pixels per unit, whatever the rotation. */
function hypotOf(g: CanvasRenderingContext2D): number {
  const m = g.getTransform();
  return Math.hypot(m.c, m.d);
}

const fades = new Map<string, HTMLCanvasElement>();
/** One column of light: clear at the top, bright near the foot. */
function fadeOf(color: string, soft: boolean): HTMLCanvasElement {
  const key = color + soft;
  let c = fades.get(key);
  if (!c) {
    c = document.createElement("canvas");
    c.width = 32;
    c.height = 64;
    const g = c.getContext("2d");
    if (g) {
      const ramp = g.createLinearGradient(0, 0, 0, 64);
      for (const [at, a] of [[0, 0], [0.45, 0.32], [0.86, 0.95], [1, 0]] as const) ramp.addColorStop(at, withAlpha(color, a));
      g.fillStyle = ramp;
      g.fillRect(0, 0, 32, 64);
      if (soft) {
        const side = g.createLinearGradient(0, 0, 32, 0);
        for (const [at, a] of [[0, 0], [0.3, 0.8], [0.5, 1], [0.7, 0.8], [1, 0]] as const) side.addColorStop(at, `rgba(0,0,0,${a})`);
        g.globalCompositeOperation = "destination-in";
        g.fillStyle = side;
        g.fillRect(0, 0, 32, 64);
      }
    }
    fades.set(key, c);
  }
  return c;
}
