import { Fragment, createElement, type ReactElement, type ReactNode } from "react";

/**
 * Paints a pet scene (the same React elements the SVG version renders) onto a
 * 2D canvas. React would diff ~150 SVG nodes and the browser would repaint the
 * whole picture for every frame; walking the element tree and drawing it once
 * is several times cheaper, and the picture is the same by construction.
 *
 * Supports the subset of SVG the pets use. Scene components must be pure
 * functions without hooks.
 */

type Props = Record<string, unknown> & { children?: ReactNode };
type Ctx2D = CanvasRenderingContext2D;

/** A node the painter draws itself; SVG shows its children, if any. */
export interface PaintProps {
  paint: (ctx: Ctx2D, frame: PaintFrame) => void;
  /** What SVG shows instead. */
  children?: ReactElement | null;
}
export function Paint({ children }: PaintProps): ReactElement | null {
  return children ?? null;
}

/**
 * Part of an image, which can also bend: cut in slices, each pushed sideways.
 * Copying a source rectangle is far cheaper than clipping the whole image.
 */
export interface BendProps {
  href: string;
  /** Where the whole image would land. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Only this part of the image, 0..1. */
  part?: readonly [number, number, number, number];
  /** "y": rows shift left and right (cloth, tails). "x": columns shift up and down (ripples). */
  axis?: "x" | "y";
  /** Shift in pet units at 0..1 along the axis. SVG shows the part straight. */
  at?: (q: number) => number;
  /** One image pixel per art pixel: hard edges when enlarged. */
  fine?: boolean;
}
export function Bend({ href, x, y, width, height, part, fine }: BendProps): ReactElement {
  const [u0, v0, u1, v1] = part ?? [0, 0, 1, 1];
  const [w, h] = [(u1 - u0) * width, (v1 - v0) * height];
  const image = createElement("image", { href, x: -u0 * width, y: -v0 * height, width, height, preserveAspectRatio: "none", style: fine ? { imageRendering: "pixelated" } : undefined });
  return createElement("svg", { x: x + u0 * width, y: y + v0 * height, width: w, height: h, viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: "none" }, image);
}

function paintBend(ctx: Ctx2D, p: BendProps, env: Env) {
  const img = imageOf(p.href);
  if (!img) return;
  const [iw, ih] = [img.naturalWidth, img.naturalHeight];
  const [u0, v0, u1, v1] = p.part ?? [0, 0, 1, 1];
  ctx.imageSmoothingEnabled = !p.fine || (p.width * env.scale) / iw < 1.6;
  // Item art is stored near its drawn size, so plain filtering is enough.
  ctx.imageSmoothingQuality = "low";
  const { at } = p;
  if (!at) {
    ctx.drawImage(img, u0 * iw, v0 * ih, (u1 - u0) * iw, (v1 - v0) * ih, p.x + u0 * p.width, p.y + v0 * p.height, (u1 - u0) * p.width, (v1 - v0) * p.height);
    return;
  }
  const rows = p.axis === "y";
  // Whole art pixels per slice; neighbours that move together are drawn as one.
  const total = Math.max(1, Math.round(rows ? ih * (v1 - v0) : iw * (u1 - u0)));
  const step = Math.max(2, Math.ceil(total / 40));
  const first = rows ? v0 * ih : u0 * iw;
  const seam = 0.6 / env.scale;
  const same = 0.35 / env.scale;
  let from = 0;
  let shift = at(rows ? v0 : u0);
  for (let k = step; from < total; k += step) {
    const done = k >= total;
    const next = done ? 0 : at((first + k + step / 2) / (rows ? ih : iw));
    if (!done && Math.abs(next - shift) < same) continue;
    const to = done ? total : k;
    const [a, n] = [first + from, to - from];
    if (rows) ctx.drawImage(img, u0 * iw, a, (u1 - u0) * iw, n, p.x + u0 * p.width + shift, p.y + (a / ih) * p.height, (u1 - u0) * p.width, (n / ih) * p.height + (done ? 0 : seam));
    else ctx.drawImage(img, a, v0 * ih, n, (v1 - v0) * ih, p.x + (a / iw) * p.width, p.y + v0 * p.height + shift, (n / iw) * p.width + (done ? 0 : seam), (v1 - v0) * p.height);
    from = to;
    shift = next;
  }
}

/** A piece of a sheet: `s` is the source rectangle in pixels. */
export interface CropProps {
  href: string;
  s: readonly [number, number, number, number];
  x: number;
  y: number;
  width: number;
  height: number;
  /** Sideways shift at 0..1 down the piece, pet units (canvas only). */
  bend?: (q: number) => number;
}
export function Crop({ href, s: [sx, sy, sw, sh], x, y, width, height }: CropProps): ReactElement {
  // The sheet's own size is unknown here; one unit per pixel needs none.
  return createElement("svg", { x, y, width, height, viewBox: `${sx} ${sy} ${sw} ${sh}`, preserveAspectRatio: "none" }, createElement("image", { href, x: 0, y: 0 }));
}

function paintCrop(ctx: Ctx2D, p: CropProps) {
  const img = imageOf(p.href);
  if (!img || p.height <= 0) return;
  const [sx, sy, sw, sh] = p.s;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "medium";
  if (!p.bend) return ctx.drawImage(img, sx, sy, sw, sh, p.x, p.y, p.width, p.height);
  const n = 12;
  for (let i = 0; i < n; i++) {
    const a = i / n;
    // Slices overlap a little, so no seam shows.
    const hh = Math.min(1 - a, 1.25 / n);
    ctx.drawImage(img, sx, sy + a * sh, sw, hh * sh, p.x + p.bend(a + 0.5 / n), p.y + a * p.height, p.width, hh * p.height);
  }
}

/** A soft round light. */
export interface GlowProps {
  x: number;
  y: number;
  r: number;
  /** Upright radius, for a flattened glow. */
  ry?: number;
  c: string;
  o: number;
}
export function Glow({ x, y, r, c, o }: GlowProps): ReactElement {
  return createElement("circle", { cx: x, cy: y, r: r * 0.6, fill: c, opacity: o * 0.4 });
}

const glows = new Map<string, HTMLCanvasElement>();
/** A blurred dot, drawn once per colour. */
export function glowOf(color: string): HTMLCanvasElement {
  let c = glows.get(color);
  if (!c) {
    c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    if (g) {
      const ramp = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      for (const [at, a] of [[0, 1], [0.25, 0.62], [0.55, 0.2], [1, 0]] as const) ramp.addColorStop(at, withAlpha(color, Math.max(0.001, a * 0.999)));
      g.fillStyle = ramp;
      g.fillRect(0, 0, 64, 64);
    }
    glows.set(color, c);
  }
  return c;
}
export function paintGlow(ctx: Ctx2D, { x, y, r, ry = r, c, o }: GlowProps) {
  if (o <= 0.01 || r <= 0) return;
  const a = ctx.globalAlpha;
  ctx.globalAlpha = a * Math.min(1, o);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "low";
  ctx.drawImage(glowOf(c), x - r, y - ry, r * 2, ry * 2);
  ctx.globalAlpha = a;
}

export interface PaintFrame {
  /** Pose clock, seconds. */
  t: number;
  /** Canvas pixels per pet unit. */
  scale: number;
  reducedMotion: boolean;
}

interface Env extends PaintFrame {
  defs: Map<string, { type: string; props: Props }>;
}

interface Style {
  fill: string;
  fillOpacity: number;
  stroke: string;
  strokeWidth: number;
  cap: CanvasLineCap;
  join: CanvasLineJoin;
}

const ROOT_STYLE: Style = { fill: "#000", fillOpacity: 1, stroke: "none", strokeWidth: 1, cap: "butt", join: "miter" };
const RAD = Math.PI / 180;

// ------------------------------------------------------------------ caches

const images = new Map<string, HTMLImageElement>();
const waiting = new Set<() => void>();

/** A decoded image, or null while it loads (`onImagesReady` fires after). */
export function imageOf(src: string): HTMLImageElement | null {
  let img = images.get(src);
  if (!img) {
    img = new Image();
    img.decoding = "async";
    img.onload = () => waiting.forEach((f) => f());
    img.src = src;
    images.set(src, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

export function onImagesReady(f: () => void): () => void {
  waiting.add(f);
  return () => waiting.delete(f);
}

const paths = new Map<string, Path2D>();
function pathOf(d: string): Path2D {
  let p = paths.get(d);
  if (!p) {
    // Animated outlines make new strings every frame; start over when full.
    if (paths.size > 600) paths.clear();
    p = new Path2D(d);
    paths.set(d, p);
  }
  return p;
}

const OP = /(translate|rotate|scale|skewX)\(([^)]*)\)/g;
/** One SVG transform operation: name and numbers. */
export function parseTransform(s: string): [string, number[]][] {
  const out: [string, number[]][] = [];
  for (const m of s.matchAll(OP)) out.push([m[1]!, m[2]!.trim().split(/[\s,]+/).map(Number)]);
  return out;
}

function applyTransform(ctx: Ctx2D, s: string) {
  for (const [op, [a = 0, b, c]] of parseTransform(s)) {
    if (op === "translate") ctx.translate(a, b ?? 0);
    else if (op === "scale") ctx.scale(a, b ?? a);
    else if (op === "skewX") ctx.transform(1, 0, Math.tan(a * RAD), 1, 0, 0);
    else if (b !== undefined && c !== undefined) {
      ctx.translate(b, c);
      ctx.rotate(a * RAD);
      ctx.translate(-b, -c);
    } else ctx.rotate(a * RAD);
  }
}

// ------------------------------------------------------------------- walk

const num = (v: unknown, d = 0): number => (v === undefined || v === null ? d : Number(v));

export function paintScene(ctx: Ctx2D, node: ReactNode, frame: PaintFrame): void {
  walk(ctx, node, { ...frame, defs: new Map() }, ROOT_STYLE);
}

function walk(ctx: Ctx2D, node: ReactNode, env: Env, style: Style): void {
  if (node === null || node === undefined || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const n of node) walk(ctx, n as ReactNode, env, style);
    return;
  }
  const el = node as ReactElement<Props>;
  let type: unknown = el.type;
  if (type === Fragment) return walk(ctx, el.props.children, env, style);
  if (type === Paint) {
    ctx.save();
    (el.props as unknown as PaintProps).paint(ctx, env);
    ctx.restore();
    return;
  }
  if (type === Bend) {
    ctx.save();
    paintBend(ctx, el.props as unknown as BendProps, env);
    ctx.restore();
    return;
  }
  if (type === Crop || type === Glow) {
    ctx.save();
    if (type === Crop) paintCrop(ctx, el.props as unknown as CropProps);
    else paintGlow(ctx, el.props as unknown as GlowProps);
    ctx.restore();
    return;
  }
  // memo() wraps the component.
  if (type && typeof type === "object" && "type" in type) type = (type as { type: unknown }).type;
  if (typeof type === "function") return walk(ctx, (type as (p: Props) => ReactNode)(el.props), env, style);
  if (typeof type === "string") drawElement(ctx, type, el.props, env, style);
}

function drawElement(ctx: Ctx2D, type: string, p: Props, env: Env, inherited: Style) {
  if (type === "defs") return collect(p.children, env);
  const cls = p.className as string | undefined;
  const opacity = num(p.opacity, 1);
  if (opacity <= 0.003) return;

  const style: Style = {
    fill: (p.fill as string) ?? inherited.fill,
    fillOpacity: num(p.fillOpacity, inherited.fillOpacity),
    stroke: (p.stroke as string) ?? inherited.stroke,
    strokeWidth: num(p.strokeWidth, inherited.strokeWidth),
    cap: (p.strokeLinecap as CanvasLineCap) ?? inherited.cap,
    join: (p.strokeLinejoin as CanvasLineJoin) ?? inherited.join,
  };

  ctx.save();
  if (opacity !== 1) ctx.globalAlpha *= opacity;
  if (p.transform) applyTransform(ctx, p.transform as string);
  if (cls) animateClass(ctx, cls, p, env);
  if (p.clipPath) clip(ctx, p.clipPath as string, env);

  switch (type) {
    case "g":
      walk(ctx, p.children, env, style);
      break;
    case "path":
      shape(ctx, pathOf(p.d as string), style, env);
      break;
    case "rect": {
      const [x, y, w, h] = [num(p.x), num(p.y), num(p.width), num(p.height)];
      if (w <= 0 || h <= 0) break;
      const rx = Math.min(num(p.rx), w / 2, h / 2);
      if (rx <= 0 && style.stroke === "none" && !style.fill.startsWith("url")) {
        if (style.fill === "none") break;
        ctx.globalAlpha *= style.fillOpacity;
        ctx.fillStyle = style.fill;
        ctx.fillRect(x, y, w, h);
        break;
      }
      const path = new Path2D();
      if (rx > 0) path.roundRect(x, y, w, h, rx);
      else path.rect(x, y, w, h);
      shape(ctx, path, style, env, [x, y, w, h]);
      break;
    }
    case "circle":
    case "ellipse": {
      const [cx, cy] = [num(p.cx), num(p.cy)];
      const rx = type === "circle" ? num(p.r) : num(p.rx);
      const ry = type === "circle" ? rx : num(p.ry);
      if (rx <= 0 || ry <= 0) break;
      const path = new Path2D();
      path.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      shape(ctx, path, style, env, [cx - rx, cy - ry, rx * 2, ry * 2]);
      break;
    }
    case "line": {
      const path = new Path2D();
      path.moveTo(num(p.x1), num(p.y1));
      path.lineTo(num(p.x2), num(p.y2));
      shape(ctx, path, { ...style, fill: "none" }, env);
      break;
    }
    case "image": {
      const img = imageOf(p.href as string);
      if (!img) break;
      let pixelated = (p.style as { imageRendering?: string } | undefined)?.imageRendering === "pixelated";
      // Item art is drawn at many sizes: below 1.6 screen pixels per art pixel, hard edges would drop rows.
      if (pixelated && p["data-fine"] && (num(p.width) * env.scale) / img.naturalWidth < 1.6) pixelated = false;
      ctx.imageSmoothingEnabled = !pixelated;
      if (!pixelated) ctx.imageSmoothingQuality = p["data-fine"] ? "low" : "medium";
      ctx.drawImage(img, num(p.x), num(p.y), num(p.width), num(p.height));
      break;
    }
    case "text": {
      ctx.font = `${num(p.fontWeight, 400)} ${num(p.fontSize, 4)}px Nunito Variable, system-ui, sans-serif`;
      ctx.textAlign = p.textAnchor === "middle" ? "center" : "left";
      const s = String(p.children ?? "");
      if (style.stroke !== "none") {
        ctx.lineJoin = "round";
        ctx.lineWidth = style.strokeWidth;
        ctx.strokeStyle = style.stroke;
        ctx.strokeText(s, 0, 0);
      }
      ctx.fillStyle = style.fill;
      ctx.fillText(s, 0, 0);
      break;
    }
  }
  ctx.restore();
}

function shape(ctx: Ctx2D, path: Path2D, s: Style, env: Env, box?: [number, number, number, number]) {
  if (s.fill !== "none") {
    const paint = s.fill.startsWith("url(") ? gradient(ctx, s.fill, env, box) : s.fill;
    if (paint) {
      const a = ctx.globalAlpha;
      ctx.globalAlpha = a * s.fillOpacity;
      ctx.fillStyle = paint;
      ctx.fill(path);
      ctx.globalAlpha = a;
    }
  }
  if (s.stroke !== "none" && s.strokeWidth > 0) {
    ctx.strokeStyle = s.stroke;
    ctx.lineWidth = s.strokeWidth;
    ctx.lineCap = s.cap;
    ctx.lineJoin = s.join;
    ctx.stroke(path);
  }
}

// ------------------------------------------------------------------- defs

const each = (node: ReactNode, f: (el: ReactElement<Props>) => void): void => {
  if (Array.isArray(node)) node.forEach((n) => each(n as ReactNode, f));
  else if (node && typeof node === "object" && "props" in node) {
    const el = node as ReactElement<Props>;
    if (el.type === Fragment) each(el.props.children, f);
    else f(el);
  }
};

function collect(children: ReactNode, env: Env) {
  each(children, (el) => {
    if (el.props.id) env.defs.set(el.props.id as string, { type: el.type as string, props: el.props });
  });
}

const refId = (url: string) => url.slice(5, -1);

function clip(ctx: Ctx2D, url: string, env: Env) {
  const def = env.defs.get(refId(url));
  if (!def) return;
  const path = new Path2D();
  let rule: CanvasFillRule = "nonzero";
  each(def.props.children, ({ type, props: q }) => {
    if (type === "path") {
      path.addPath(pathOf(q.d as string));
      if (q.clipRule === "evenodd") rule = "evenodd";
    } else if (type === "rect") path.rect(num(q.x), num(q.y), num(q.width), num(q.height));
  });
  ctx.clip(path, rule);
}

/** objectBoundingBox gradients, which is all the pets use. */
function gradient(ctx: Ctx2D, url: string, env: Env, box?: [number, number, number, number]): CanvasGradient | null {
  const def = env.defs.get(refId(url));
  if (!def || !box) return null;
  const [x, y, w, h] = box;
  const q = def.props;
  const g =
    def.type === "radialGradient"
      ? ctx.createRadialGradient(x + num(q.cx, 0.5) * w, y + num(q.cy, 0.5) * h, 0, x + num(q.cx, 0.5) * w, y + num(q.cy, 0.5) * h, num(q.r, 0.5) * w)
      : ctx.createLinearGradient(x + num(q.x1) * w, y + num(q.y1) * h, x + num(q.x2, 1) * w, y + num(q.y2) * h);
  each(q.children, ({ props: s }) => {
    const at = String(s.offset ?? "0");
    g.addColorStop(at.endsWith("%") ? parseFloat(at) / 100 : Number(at), withAlpha(s.stopColor as string, num(s.stopOpacity, 1)));
  });
  return g;
}

/** `#rgb`/`#rrggbb` plus an opacity; other colours pass through. */
export function withAlpha(c: string, a: number): string {
  if (a >= 1 || !c.startsWith("#")) return c;
  const hex = c.length === 4 ? c.replace(/#(.)(.)(.)/, "#$1$1$2$2$3$3") : c;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

// -------------------------------------------------------------- pet.css

const lerp = (a: number, b: number, q: number) => a + (b - a) * q;
/** cubic-bezier(0.16, 1, 0.3, 1), close enough for a one-second puff. */
const outExpo = (q: number) => 1 - Math.pow(1 - q, 4);
/** Keyframe tracks: [time, value]. */
const track = (q: number, ks: [number, number][]) => {
  for (let i = 1; i < ks.length; i++) {
    const [t1, v1] = ks[i]!;
    const [t0, v0] = ks[i - 1]!;
    if (q <= t1) return lerp(v0, v1, outExpo((q - t0) / (t1 - t0)));
  }
  return ks[ks.length - 1]![1];
};

/** The same motion as pet.css, driven by the pose clock instead of CSS. */
function animateClass(ctx: Ctx2D, cls: string, p: Props, env: Env) {
  if (cls.startsWith("cp-p ")) {
    const css = p.style as Record<string, string | number> | undefined;
    const q = Math.min(1, Math.max(0, (env.t - Number(css?.["--born"] ?? env.t)) / (parseFloat(String(css?.["--life"] ?? 1)) || 1)));
    const alpha = (v: number) => (ctx.globalAlpha *= Math.max(0, Math.min(1, v)));
    switch (cls.slice(5)) {
      case "cp-heart": {
        ctx.translate(0, track(q, [[0, 0], [0.15, -1], [1, -9]]));
        const s = track(q, [[0, 0.3], [0.15, 1.15], [1, 0.9]]);
        ctx.scale(s, s);
        alpha(track(q, [[0, 0], [0.15, 1], [1, 0]]));
        break;
      }
      case "cp-sparkle": {
        ctx.rotate(track(q, [[0, 0], [0.3, 45], [1, 120]]) * RAD);
        const s = track(q, [[0, 0], [0.3, 1.2], [1, 0]]);
        ctx.scale(s || 0.001, s || 0.001);
        alpha(track(q, [[0, 0], [0.3, 1], [1, 0]]));
        break;
      }
      case "cp-zzz": {
        const s = lerp(0.5, 1.3, q);
        ctx.translate(5 * q, -9 * q);
        ctx.scale(s, s);
        alpha(q < 0.25 ? q / 0.25 : 1 - (q - 0.25) / 0.75);
        break;
      }
      case "cp-confetti": {
        const e = outExpo(q);
        ctx.translate((Number(css?.["--hue"] ?? 180) - 180) * 0.04 * e, 16 * e);
        ctx.rotate(540 * e * RAD);
        alpha(1 - e);
        break;
      }
      case "cp-sweat":
        ctx.translate(0, 8 * q * q);
        alpha(1 - q * q);
        break;
      case "cp-dust": {
        const e = outExpo(q);
        const s = lerp(0.4, 2.2, e);
        ctx.scale(s, s);
        alpha(0.9 * (1 - e));
        break;
      }
      case "cp-xp": {
        ctx.translate(0, track(q, [[0, 2], [0.18, 0], [1, -8]]));
        const s = track(q, [[0, 0.6], [0.18, 1.1], [1, 1]]);
        ctx.scale(s, s);
        alpha(q < 0.18 ? q / 0.18 : q < 0.7 ? 1 : 1 - (q - 0.7) / 0.3);
        break;
      }
    }
    return;
  }
  if (env.reducedMotion) return;
  if (cls === "cp-aura") {
    const s = 1 + 0.06 * -Math.cos((env.t / 1.6) * Math.PI * 2);
    ctx.translate(num(p.cx), num(p.cy));
    ctx.scale(s, s);
    ctx.translate(-num(p.cx), -num(p.cy));
  } else if (cls.startsWith("cp-speed")) {
    const q = (env.t / 0.35) % 1;
    ctx.globalAlpha *= Math.sin(q * Math.PI);
    if (cls === "cp-speed-side") ctx.translate(lerp(3, -4, q), 0);
    else ctx.translate(0, cls === "cp-speed-up" ? lerp(3, -3, q) : lerp(-3, 3, q));
  }
}
