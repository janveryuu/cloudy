import type { IslandSkin } from "../../island/skins";
import { NativePath, host, type NativeContext } from "../canvas";
import { iconPath, type IconName } from "../icons";
import { Spring, type SpringSetup } from "../motion";

/** Drawing in window units, in the island's colours, and remembering what moves. */

/** Something the mouse can press, in window units. */
export interface Spot {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  click?: () => void;
  twice?: () => void;
  /** Files that leave with the cursor when this is dragged. */
  files?: string[];
}

/** What one view keeps between its frames. */
export class Memory {
  readonly born: number;
  private springs = new Map<string, Spring>();
  private values = new Map<string, { now: string; was: string | null; at: number }>();
  private starts = { key: "", value: 0 };
  spots: Spot[] = [];
  private last = 0;
  passed = 0;

  constructor(now: number) {
    this.born = this.last = now;
  }

  begin(now: number): void {
    this.passed = Math.max(0, now - this.last) / 1000;
    this.last = now;
    this.spots = [];
  }

  spring(id: string, to: number, from: number): Spring {
    let s = this.springs.get(id);
    if (!s) this.springs.set(id, (s = new Spring(from, to)));
    s.to = to;
    return s;
  }

  /** `value` as it was when `key` was new. */
  start(key: string, value: number): number {
    if (this.starts.key !== key) this.starts = { key, value };
    return this.starts.value;
  }

  value(id: string, now: string, at: number) {
    let v = this.values.get(id);
    if (!v) this.values.set(id, (v = { now, was: null, at: -1e9 }));
    else if (v.now !== now) Object.assign(v, { was: v.now, now, at });
    return v;
  }
}

export const mixed = (hex: string, alpha: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`;
};

const shapes = {
  round(x: number, y: number, w: number, h: number, r: number): NativePath {
    const p = new NativePath();
    const k = Math.min(r, w / 2, h / 2);
    if (k <= 0) p.rect(x, y, w, h);
    else p.roundRect(x, y, w, h, k);
    return p;
  },
  circle(x: number, y: number, r: number): NativePath {
    const p = new NativePath();
    p.ellipse(x, y, r, r, 0, 0, Math.PI * 2);
    return p;
  },
};

/** Shapes and movement, in no colours of its own. */
export class Brush {
  /** Milliseconds until this view changes on its own. */
  wait = Infinity;
  /** Nothing moves on its own: reduced motion. */
  calm = false;

  constructor(
    readonly ctx: NativeContext,
    readonly scale: number,
    readonly now: number,
    readonly memory: Memory,
    /** The spot under the cursor, and whether it is pressed. */
    readonly over: string | null,
    readonly down: boolean,
  ) {}

  // ----------------------------------------------------------- movement

  /** Milliseconds this view has been here. */
  get age(): number {
    return this.now - this.memory.born;
  }

  /** Draw again after this long at the latest. */
  again(ms: number): void {
    this.wait = Math.min(this.wait, ms);
  }

  /** Runs `f(ms)` on the way from 0 to `length` ms after `delay`, then holds the end. */
  entry(delay: number, length: number, f: (ms: number) => number): number {
    const ms = this.age - delay;
    if (this.calm || ms >= length) return f(Infinity);
    this.again(0);
    return f(Math.max(0, ms));
  }

  /** A number that follows `to` on a spring. */
  follow(id: string, to: number, setup: SpringSetup, from = to): number {
    const s = this.memory.spring(id, to, from);
    if (this.calm) s.snap(to);
    if (s.still) return to;
    s.step(this.memory.passed, setup);
    this.again(0);
    return s.x;
  }

  /** The text before this one, and how long ago it changed. */
  changed(id: string, now: string): { was: string | null; ms: number } {
    const v = this.memory.value(id, now, this.now);
    return { was: v.was, ms: this.calm ? Infinity : this.now - v.at };
  }

  // ------------------------------------------------------------- shapes

  box(x: number, y: number, w: number, h: number, r: number, color: string): void {
    this.ctx.fillStyle = color;
    this.ctx.fill(shapes.round(x, y, w, h, r));
  }

  dot(x: number, y: number, r: number, color: string): void {
    this.ctx.fillStyle = color;
    this.ctx.fill(shapes.circle(x, y, r));
  }

  circle(x: number, y: number, r: number, line: number, color: string): void {
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = line;
    this.ctx.stroke(shapes.circle(x, y, r));
  }

  frame(x: number, y: number, w: number, h: number, r: number, line: number, color: string): void {
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = line;
    this.ctx.stroke(shapes.round(x, y, w, h, r));
  }

  /** Keeps what `draw` paints inside a rounded box. */
  within(x: number, y: number, w: number, h: number, r: number, draw: () => void): void {
    this.ctx.save();
    this.ctx.clip(shapes.round(x, y, w, h, r));
    draw();
    this.ctx.restore();
  }

  /** Draws moved, grown around (x, y), turned and faded. */
  at(x: number, y: number, grow: number, alpha: number, draw: () => void, turn = 0): void {
    if (alpha <= 0 || grow <= 0) return;
    this.ctx.save();
    this.ctx.globalAlpha *= Math.min(1, alpha);
    this.ctx.translate(x, y);
    this.ctx.rotate(turn);
    this.ctx.scale(grow, grow);
    this.ctx.translate(-x, -y);
    draw();
    this.ctx.restore();
  }

  icon(name: IconName, x: number, y: number, size: number, color: string, line = 2): void {
    const c = this.ctx;
    c.save();
    c.translate(x - size / 2, y - size / 2);
    c.scale(size / 24, size / 24);
    c.strokeStyle = color;
    c.lineWidth = line;
    c.lineCap = c.lineJoin = "round";
    c.stroke(iconPath(name));
    c.restore();
  }

  /** A picture filling a rounded box (`cover`), or whole inside it. False: it isn't there. */
  image(src: string, x: number, y: number, w: number, h: number, r: number, cover = true): boolean {
    const [id, pw, ph] = host().image(src, Math.ceil(Math.max(w, h) * this.scale * 1.5));
    if (id === undefined || !pw || !ph) return false;
    const k = cover ? Math.max(w / pw, h / ph) : Math.min(w / pw, h / ph);
    const [sw, sh] = [Math.min(pw, w / k), Math.min(ph, h / k)];
    const [tw, th] = [sw * k, sh * k];
    this.within(x, y, w, h, r, () => this.ctx.stamp(id, (pw - sw) / 2, (ph - sh) / 2, sw, sh, x + (w - tw) / 2, y + (h - th) / 2, tw, th));
    return true;
  }

  // --------------------------------------------------------------- text

  width(s: string, size: number, weight: number): number {
    return s ? host().width(s, size, weight, true) : 0;
  }

  /** One line from `x`, centred on `y`, ending in "…" past `most`. Returns the room it took. */
  text(s: string, x: number, y: number, size: number, weight: number, color: string, most = 0): number {
    this.ctx.line(s, x, y, size, weight, color, most, true);
    const w = this.width(s, size, weight);
    return most > 0 ? Math.min(w, most) : w;
  }

  // -------------------------------------------------------------- mouse

  spot(s: Spot): { over: boolean; down: boolean } {
    this.memory.spots.push(s);
    const over = this.over === s.id;
    return { over, down: over && this.down };
  }
}

/** In the island's colours. */
export class Pen extends Brush {
  constructor(
    ctx: NativeContext,
    scale: number,
    readonly skin: IslandSkin,
    now: number,
    memory: Memory,
    over: string | null,
    down: boolean,
    /** Where the view's corner is in the window. */
    readonly x: number,
    readonly y: number,
  ) {
    super(ctx, scale, now, memory, over, down);
  }

  fg(alpha: number): string {
    return mixed(this.skin.text, alpha);
  }
}
