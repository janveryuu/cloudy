/**
 * A stand-in for the browser's 2D canvas, for the scenes that run without a
 * browser. Calls become numbers that Direct2D replays (crates/cloudy-stage,
 * paint.rs); every code and argument order here must match that file.
 */

/** What the desktop core offers to scenes (crates/cloudy-stage, script.rs). */
export interface Host {
  now(): number;
  string(kind: 0 | 1 | 2, id: number, text: string): void;
  forget(): void;
  /** Number, width, height; nothing when it can't be read. `most`: longest side worth keeping. */
  image(src: string, most?: number): number[];
  /** Lets a picture go that won't be needed again. */
  release(src: string): void;
  /** The newest picture the app makes as it goes, taking the place of `old`. -1: nothing new. */
  live(name: string, old: number): number;
  /** A picture so blurred that only its colours are left. As `image`; `release` lets it go too. */
  soft(src: string): number[];
  /** A moving picture: number, width, height and milliseconds of every frame. */
  frames(src: string, most: number): number[];
  /** Lets one picture go by its number: a frame, `pixels` or a `live` one. */
  drop(id: number): void;
  /** Main colour of a picture: r, g, b. */
  tint(src: string): number[];
  pixels(w: number, h: number, data: Uint8Array): number;
  layer(surface: number, slot: number, ops: Float32Array, n: number): void;
  present(surface: number, l: number, t: number, r: number, b: number): void;
  measure(text: string, size: number, weight: number): number;
  /** Width of a line drawn with `NativeContext.line`. `system`: in Windows' own font. */
  width(text: string, size: number, weight: number, even: boolean, system?: boolean): number;
  invoke(name: string, args: string): string;
  log(message: string): void;
}
declare const __host: Host;
export const host = (): Host => __host;

const SAVE = 1, RESTORE = 2, TRANSLATE = 3, ROTATE = 4, SCALE = 5, TRANSFORM = 6, SET_TRANSFORM = 7, ALPHA = 8;
const IMAGE = 9, FILL_RECT = 10, FILL = 11, STROKE = 12, CLIP = 13, TEXT = 14, FILL_EVEN_ODD = 15, ART_PIXEL = 16, LINE_OF_TEXT = 17, SHADOW = 18, LIQUID = 19, SYSTEM_LINE = 20;
const SVG = 0, RECT = 1, ROUND_RECT = 2, ELLIPSE = 3, MOVE = 4, LINE = 5, CLOSE = 6;

/** Area and opacity of the layer come first. */
const HEAD = 5;

// ---------------------------------------------------------------- strings

/** Colours, paths and text go over once and are named by number after that. */
const known: [Map<string, number>, Map<string, number>, Map<string, number>] = [new Map(), new Map(), new Map()];
let count = 0;
/** Animated paths make new strings every frame: start over when this many piled up. */
const FULL = 4000;
/** Changes whenever old numbers stop being valid, so everything must be drawn again. */
export let epoch = 0;

function idOf(kind: 0 | 1 | 2, s: string): number {
  let id = known[kind].get(s);
  if (id === undefined) {
    id = count++;
    known[kind].set(s, id);
    host().string(kind, id, s);
  }
  return id;
}

/** Call between frames, never while drawing. */
export function tidyStrings(): void {
  if (count < FULL) return;
  known.forEach((m) => m.clear());
  count = 0;
  epoch++;
  host().forget();
}

// ------------------------------------------------------------------ paths

/** Numbers, with SVG path data left as text until it is drawn. */
type Segments = (number | string)[];

export class NativePath {
  segs: Segments = [];
  constructor(d?: string) {
    if (d) this.segs.push(d);
  }
  addPath(p: NativePath) {
    for (const s of p.segs) this.segs.push(s);
  }
  rect(x: number, y: number, w: number, h: number) {
    this.segs.push(RECT, x, y, w, h);
  }
  roundRect(x: number, y: number, w: number, h: number, r: number) {
    this.segs.push(ROUND_RECT, x, y, w, h, r);
  }
  ellipse(x: number, y: number, rx: number, ry: number, _turn: number, from: number, to: number) {
    this.segs.push(ELLIPSE, x, y, rx, ry, from, to);
  }
  arc(x: number, y: number, r: number, from: number, to: number) {
    this.segs.push(ELLIPSE, x, y, r, r, from, to);
  }
  moveTo(x: number, y: number) {
    this.segs.push(MOVE, x, y);
  }
  lineTo(x: number, y: number) {
    this.segs.push(LINE, x, y);
  }
  closePath() {
    this.segs.push(CLOSE);
  }
}

// --------------------------------------------------------------- pictures

export class NativeImage {
  id = -1;
  naturalWidth = 0;
  naturalHeight = 0;
  complete = false;
  decoding = "";
  onload: (() => void) | null = null;
  set src(s: string) {
    const [id, w, h] = host().image(s);
    if (id !== undefined && w && h) [this.id, this.naturalWidth, this.naturalHeight] = [id, w, h];
    this.complete = true;
  }
}

class Gradient {
  stops: [number, string][] = [];
  constructor(readonly at: readonly number[], readonly radial: boolean) {}
  addColorStop(at: number, color: string) {
    this.stops.push([at, color]);
  }
}

/** r, g, b in 0..255 and opacity of a CSS colour. */
export const rgba = (c: string): [number, number, number, number] => {
  if (c.startsWith("#")) {
    const n = parseInt(c.length === 4 ? c.replace(/#(.)(.)(.)/, "$1$1$2$2$3$3") : c.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255, 1];
  }
  const [r = 0, g = 0, b = 0, a = 1] = (c.match(/[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
  return [r, g, b, a];
};

/** Colour of a gradient at 0..1, not premultiplied. */
function mix(stops: [number, [number, number, number, number]][], q: number): [number, number, number, number] {
  let before = stops[0]!;
  for (const s of stops) {
    if (q <= s[0]) {
      const k = s[0] === before[0] ? 1 : (q - before[0]) / (s[0] - before[0]);
      return before[1].map((v, i) => v + (s[1][i]! - v) * k) as [number, number, number, number];
    }
    before = s;
  }
  return before[1];
}

/** Small off-screen canvases (glows, shafts of light): whole-canvas gradients only. */
class SoftCanvas {
  width = 0;
  height = 0;
  private data: Float32Array | null = null;
  private id = -1;

  getContext() {
    const paint = (g: Gradient, keep: boolean) => {
      const [w, h] = [this.width, this.height];
      const fresh = !this.data;
      const px = (this.data ??= new Float32Array(w * h * 4));
      const stops = g.stops.map(([at, c]) => [at, rgba(c)] as [number, [number, number, number, number]]);
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = g.at;
      const len = (x1 - x0) ** 2 + (y1 - y0) ** 2;
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i += 4) {
          const [dx, dy] = [x + 0.5 - x0, y + 0.5 - y0];
          const q = g.radial ? Math.hypot(dx, dy) / x1 : (dx * (x1 - x0) + dy * (y1 - y0)) / len;
          const c = mix(stops, Math.max(0, Math.min(1, q)));
          if (keep) px[i + 3]! *= c[3];
          else if (fresh) px.set(c, i);
        }
    };
    return {
      fillStyle: null as unknown,
      globalCompositeOperation: "source-over",
      createRadialGradient: (x: number, y: number, _r0: number, _x: number, _y: number, r: number) => new Gradient([x, y, r], true),
      createLinearGradient: (x0: number, y0: number, x1: number, y1: number) => new Gradient([x0, y0, x1, y1], false),
      fillRect() {
        if (this.fillStyle instanceof Gradient) paint(this.fillStyle, this.globalCompositeOperation === "destination-in");
      },
    };
  }

  picture(): number {
    if (this.id < 0 && this.data) {
      const out = new Uint8Array(this.data.length);
      for (let i = 0; i < out.length; i++) out[i] = i % 4 === 3 ? Math.round(this.data[i]! * 255) : Math.round(this.data[i]!);
      this.id = host().pixels(this.width, this.height, out);
      this.data = null;
    }
    return this.id;
  }
}

// ---------------------------------------------------------------- context

const CAPS: Record<string, number> = { butt: 0, round: 1, square: 2 };
const JOINS: Record<string, number> = { miter: 0, round: 1, bevel: 2 };
const ALIGN: Record<string, number> = { left: 0, start: 0, center: 1, right: 2, end: 2 };

export interface LiquidBar {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  bumpX: number;
  /** 0 flat .. 1 fully risen. */
  bump: number;
  /** 0 to 1 each. */
  fill: readonly [number, number, number];
  glass: number;
  highlight: number;
  shadow: number;
  /** 0 bottom, 1 left, 2 right. */
  side: number;
  scale: number;
  /** The picture glass bends (-1: none), and where it is: left, top, width, height. */
  behind: number;
  at: readonly [number, number, number, number];
}

/** One saved state. `sent`: Direct2D was told to save too, with this opacity. */
interface Saved {
  alpha: number;
  smooth: boolean;
  a: number;
  b: number;
  c: number;
  d: number;
  sent: boolean;
  sentAlpha: number;
}

export class NativeContext {
  fillStyle: string | Gradient = "#000";
  strokeStyle: string | Gradient = "#000";
  lineWidth = 1;
  lineCap = "butt";
  lineJoin = "miter";
  lineDashOffset = 0;
  textAlign = "left";
  font = "400 4px";
  globalAlpha = 1;
  imageSmoothingEnabled = true;
  imageSmoothingQuality = "low";
  globalCompositeOperation = "source-over";

  private ops = new Float32Array(16384);
  private n = HEAD;
  private stack: Saved[] = [];
  private depth = 0;
  private sentAlpha = 1;
  private dash: number[] = [];
  private path = new NativePath();
  // The turning and scaling part of the current transform.
  private a = 1;
  private b = 0;
  private c = 0;
  private d = 1;

  /** Starts a new picture. */
  begin(): void {
    this.n = HEAD;
    this.depth = 0;
    this.globalAlpha = this.sentAlpha = 1;
    this.imageSmoothingEnabled = true;
    this.dash = [];
    [this.a, this.b, this.c, this.d] = [1, 0, 0, 1];
  }

  /** Hands the picture over: where it sits on the surface, in pixels, and its opacity. */
  commit(surface: number, slot: number, area: readonly [number, number, number, number], alpha: number): void {
    this.ops.set(area, 0);
    this.ops[4] = alpha;
    host().layer(surface, slot, this.ops, this.n);
  }

  /** Numbers in the current picture. */
  get size(): number {
    return this.n;
  }

  private room(extra: number): void {
    if (this.n + extra < this.ops.length) return;
    const bigger = new Float32Array((this.ops.length + extra) * 2);
    bigger.set(this.ops);
    this.ops = bigger;
  }

  // -------------------------------------------------------------- state

  save(): void {
    let s = this.stack[this.depth];
    if (!s) this.stack[this.depth] = s = { alpha: 1, smooth: true, a: 1, b: 0, c: 0, d: 1, sent: false, sentAlpha: 1 };
    this.depth++;
    s.alpha = this.globalAlpha;
    s.smooth = this.imageSmoothingEnabled;
    s.a = this.a;
    s.b = this.b;
    s.c = this.c;
    s.d = this.d;
    s.sent = false;
  }

  restore(): void {
    if (this.depth === 0) return;
    const s = this.stack[--this.depth]!;
    this.globalAlpha = s.alpha;
    this.imageSmoothingEnabled = s.smooth;
    this.a = s.a;
    this.b = s.b;
    this.c = s.c;
    this.d = s.d;
    if (s.sent) {
      this.room(1);
      this.ops[this.n++] = RESTORE;
      this.sentAlpha = s.sentAlpha;
    }
  }

  /** Most saved states never change anything Direct2D has to undo, so it only hears of those that do. */
  private touch(): void {
    this.room(16);
    if (this.depth === 0) return;
    const s = this.stack[this.depth - 1]!;
    if (s.sent) return;
    s.sent = true;
    s.sentAlpha = this.sentAlpha;
    this.ops[this.n++] = SAVE;
  }

  private opacity(): void {
    this.room(32);
    if (this.globalAlpha === this.sentAlpha) return;
    this.sentAlpha = this.globalAlpha;
    this.ops[this.n++] = ALPHA;
    this.ops[this.n++] = this.globalAlpha;
  }

  translate(x: number, y: number): void {
    if (x === 0 && y === 0) return;
    this.touch();
    const o = this.ops;
    o[this.n++] = TRANSLATE;
    o[this.n++] = x;
    o[this.n++] = y;
  }

  rotate(r: number): void {
    if (r === 0) return;
    this.touch();
    this.ops[this.n++] = ROTATE;
    this.ops[this.n++] = r;
    const [s, k] = [Math.sin(r), Math.cos(r)];
    this.turn(k, s, -s, k);
  }

  scale(x: number, y: number): void {
    if (x === 1 && y === 1) return;
    this.touch();
    const o = this.ops;
    o[this.n++] = SCALE;
    o[this.n++] = x;
    o[this.n++] = y;
    this.a *= x;
    this.b *= x;
    this.c *= y;
    this.d *= y;
  }

  transform(a: number, b: number, c: number, d: number, x: number, y: number): void {
    this.touch();
    this.put(TRANSFORM, a, b, c, d, x, y);
    this.turn(a, b, c, d);
  }

  setTransform(a: number, b: number, c: number, d: number, x: number, y: number): void {
    this.touch();
    this.put(SET_TRANSFORM, a, b, c, d, x, y);
    [this.a, this.b, this.c, this.d] = [a, b, c, d];
  }

  getTransform() {
    return { a: this.a, b: this.b, c: this.c, d: this.d };
  }

  private turn(a: number, b: number, c: number, d: number): void {
    const [pa, pb, pc, pd] = [this.a, this.b, this.c, this.d];
    this.a = pa * a + pc * b;
    this.b = pb * a + pd * b;
    this.c = pa * c + pc * d;
    this.d = pb * c + pd * d;
  }

  private put(...v: number[]): void {
    this.room(v.length);
    for (const x of v) this.ops[this.n++] = x;
  }

  // ----------------------------------------------------------- pictures

  clearRect(): void {
    // Every picture starts empty.
  }

  drawImage(img: NativeImage | SoftCanvas, ...at: number[]): void {
    const soft = img instanceof SoftCanvas;
    const id = soft ? img.picture() : img.id;
    if (id < 0) return;
    this.opacity();
    const o = this.ops;
    let n = this.n;
    o[n++] = IMAGE;
    o[n++] = id;
    if (at.length === 4) {
      o[n++] = 0;
      o[n++] = 0;
      o[n++] = soft ? img.width : img.naturalWidth;
      o[n++] = soft ? img.height : img.naturalHeight;
    }
    for (let i = 0; i < at.length; i++) o[n++] = at[i]!;
    o[n++] = !this.imageSmoothingEnabled ? 0 : this.imageSmoothingQuality === "low" ? 1 : 2;
    this.n = n;
  }

  // ------------------------------------------------------------- shapes

  private paint(style: string | Gradient): void {
    if (typeof style === "string") {
      this.ops[this.n++] = 0;
      this.ops[this.n++] = idOf(0, style);
      return;
    }
    this.room(16 + style.stops.length * 2);
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = style.at;
    this.put(style.radial ? 2 : 1, x0, y0, x1, y1, style.stops.length);
    for (const [at, c] of style.stops) this.put(at, idOf(0, c));
  }

  private outline(p: NativePath): void {
    const segs = p.segs;
    this.room(segs.length * 2 + 2);
    const o = this.ops;
    const head = this.n++;
    let n = this.n;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i]!;
      if (typeof s === "number") o[n++] = s;
      else {
        o[n++] = SVG;
        o[n++] = idOf(1, s);
      }
    }
    this.n = n;
    o[head] = n - head - 1;
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    this.opacity();
    this.ops[this.n++] = FILL_RECT;
    this.paint(this.fillStyle);
    const o = this.ops;
    o[this.n++] = x;
    o[this.n++] = y;
    o[this.n++] = w;
    o[this.n++] = h;
  }

  private color = "";
  private colorId = 0;
  private colorEpoch = -1;

  /** One of the thousand little squares a fire is made of. The core places and fades it like `Brush.px`. */
  artPixel(x: number, y: number, c: string, o: number, s: number, tall: number): void {
    if (o <= 0.02) return;
    if (c !== this.color || epoch !== this.colorEpoch) {
      this.colorId = idOf(0, c);
      this.color = c;
      this.colorEpoch = epoch;
    }
    if (this.n + 8 >= this.ops.length) this.room(8);
    const ops = this.ops;
    let n = this.n;
    ops[n++] = ART_PIXEL;
    ops[n++] = this.colorId;
    ops[n++] = o;
    ops[n++] = x;
    ops[n++] = y;
    ops[n++] = s;
    ops[n++] = tall;
    this.n = n;
  }

  fill(p?: NativePath | string, rule = p): void {
    this.opacity();
    this.ops[this.n++] = rule === "evenodd" ? FILL_EVEN_ODD : FILL;
    this.paint(this.fillStyle);
    this.outline(p instanceof NativePath ? p : this.path);
  }

  stroke(p: NativePath = this.path): void {
    this.opacity();
    this.ops[this.n++] = STROKE;
    this.paint(this.strokeStyle);
    this.put(this.lineWidth, CAPS[this.lineCap] ?? 0, JOINS[this.lineJoin] ?? 0, this.lineDashOffset, this.dash.length, ...this.dash);
    this.outline(p);
  }

  clip(p?: NativePath | string, rule = p): void {
    this.touch();
    this.ops[this.n++] = CLIP;
    this.ops[this.n++] = rule === "evenodd" ? 1 : 0;
    this.outline(p instanceof NativePath ? p : this.path);
  }

  setLineDash(d: number[]): void {
    this.dash = d;
  }
  beginPath(): void {
    this.path = new NativePath();
  }
  moveTo(x: number, y: number): void {
    this.path.moveTo(x, y);
  }
  lineTo(x: number, y: number): void {
    this.path.lineTo(x, y);
  }
  closePath(): void {
    this.path.closePath();
  }
  arc(x: number, y: number, r: number, from: number, to: number): void {
    this.path.arc(x, y, r, from, to);
  }
  ellipse(x: number, y: number, rx: number, ry: number, turn: number, from: number, to: number): void {
    this.path.ellipse(x, y, rx, ry, turn, from, to);
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.path.rect(x, y, w, h);
  }
  roundRect(x: number, y: number, w: number, h: number, r: number): void {
    this.path.roundRect(x, y, w, h, r);
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): Gradient {
    return new Gradient([x0, y0, x1, y1], false);
  }
  /** Rings that share a middle and start at 0, which is all the scenes use. */
  createRadialGradient(x: number, y: number, _r0: number, _x: number, _y: number, r: number): Gradient {
    return new Gradient([x, y, r], true);
  }

  // --------------------------------------------------------------- text

  fillText(s: string, x: number, y: number): void {
    this.text(s, x, y, this.fillStyle, 0);
  }
  strokeText(s: string, x: number, y: number): void {
    this.text(s, x, y, this.strokeStyle, this.lineWidth);
  }
  private text(s: string, x: number, y: number, style: string | Gradient, line: number): void {
    if (!s) return;
    const [, weight = "400", size = "4"] = /^(\d+) ([\d.]+)px/.exec(this.font) ?? [];
    this.opacity();
    this.ops[this.n++] = TEXT;
    this.paint(style);
    this.put(idOf(2, s), x, y, Number(size), Number(weight), ALIGN[this.textAlign] ?? 0, line);
  }
  /**
   * One line of the interface's own text, centred on `middle`. Letters the font
   * lacks come from Windows' fonts; past `most` (0: any width) it ends in "…".
   * `even`: digits all take the same room. `system`: in Windows' own font.
   */
  line(s: string, x: number, middle: number, size: number, weight: number, color: string, most = 0, even = false, system = false): void {
    if (!s) return;
    this.opacity();
    this.ops[this.n++] = system ? SYSTEM_LINE : LINE_OF_TEXT;
    this.paint(color);
    this.put(idOf(2, s), x, middle, size, weight, most, even ? 1 : 0);
  }

  /**
   * A dock's body (crates/cloudy-stage, liquid.rs). Everything is in window units
   * laid out as at the bottom, whatever this context was moved or turned to;
   * only `at`, the part of the window the picture shows, is in pixels.
   */
  liquid(key: number, b: LiquidBar): void {
    this.opacity();
    this.put(LIQUID, key, b.behind, ...b.at, b.x0, b.y0, b.x1, b.y1, b.bumpX, b.bump, ...b.fill, b.glass, b.highlight, b.shadow, b.side, b.scale);
  }

  /** The soft shadow of a box; `blur` as in CSS. */
  shadow(x: number, y: number, w: number, h: number, blur: number, color: string): void {
    this.opacity();
    this.put(SHADOW, idOf(0, color), x, y, w, h, blur / 2);
  }

  /** A picture by its number, stretched. */
  stamp(id: number, sx: number, sy: number, sw: number, sh: number, x: number, y: number, w: number, h: number): void {
    this.opacity();
    this.put(IMAGE, id, sx, sy, sw, sh, x, y, w, h, 2);
  }

  measureText(s: string): { width: number } {
    const [, weight = "400", size = "4"] = /^(\d+) ([\d.]+)px/.exec(this.font) ?? [];
    return { width: host().measure(s, Number(size), Number(weight)) };
  }
}

/** Gives the shared drawing code the few browser objects it reaches for. */
export function installCanvas(): void {
  Object.assign(globalThis, {
    Path2D: NativePath,
    Image: NativeImage,
    document: { createElement: () => new SoftCanvas() },
  });
}
