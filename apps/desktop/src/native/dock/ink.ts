import { THEME_FADE_MS } from "../../dock/bulge";
import { hexToRgb, themeVars, type DockTheme } from "../../dock/themes";
import { epoch, host, rgba, NativePath } from "../canvas";
import { iconPath, type IconName } from "../icons";
import { Brush } from "../island/pen";
import { bezier } from "../motion";

/** The dock's colours, fading from one theme into the next, and a pen that writes in Windows' font. */

type Rgba = [number, number, number, number];
const TOKENS = { well: "--d-well", hover: "--d-hover", text: "--d-text", muted: "--d-muted", divider: "--d-divider", popover: "--d-popover", popoverText: "--d-popover-text" } as const;
export type Token = keyof typeof TOKENS;

/** dock.css: every colour changes at this pace. */
export const COLOR_MS = 280;
export const EASE = bezier(0.22, 1, 0.36, 1);

const text = ([r, g, b, a]: Rgba) => `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${+a.toFixed(3)})`;

/** Between two colours, the way CSS fades them. */
export function blend(a: Rgba, b: Rgba, t: number): Rgba {
  const o = a[3] + (b[3] - a[3]) * t;
  if (o <= 0) return [b[0], b[1], b[2], 0];
  const part = (i: 0 | 1 | 2) => (a[i] * a[3] * (1 - t) + b[i] * b[3] * t) / o;
  return [part(0), part(1), part(2), o];
}

/** What the bar itself is made of. */
export interface Look {
  fill: [number, number, number];
  glass: number;
  highlight: number;
  shadow: number;
}

export class Inks {
  private from: Record<Token, Rgba> | null = null;
  private to!: Record<Token, Rgba>;
  private lookFrom!: Look;
  private lookTo!: Look;
  private at = -1e9;
  private key = "";
  theme!: DockTheme;
  /** Current colours, ready to draw with. */
  now = {} as Record<Token, string>;
  look!: Look;

  /** `calm`: change at once. True when there is something to fade. */
  wear(t: DockTheme, at: number, calm: boolean): void {
    const key = JSON.stringify(t);
    if (key === this.key) return;
    const first = this.key === "";
    this.key = key;
    this.theme = t;
    const vars = themeVars(t);
    const to = {} as Record<Token, Rgba>;
    for (const k of Object.keys(TOKENS) as Token[]) to[k] = rgba(vars[TOKENS[k]]!);
    const glass = t.id === "glass";
    // Glass keeps the last plain colour underneath, for the way back.
    const fill = glass ? (this.look?.fill ?? hexToRgb("#e9e2d5")) : hexToRgb(t.fill);
    const look = { fill, glass: glass ? 1 : 0, highlight: t.highlight, shadow: t.shadow };
    this.from = first || calm ? null : this.mix(at);
    this.lookFrom = this.look ?? look;
    [this.to, this.lookTo, this.at] = [to, look, at];
    this.step(at);
  }

  private mix(now: number): Record<Token, Rgba> {
    if (!this.from) return this.to;
    const k = EASE((now - this.at) / COLOR_MS);
    const out = {} as Record<Token, Rgba>;
    for (const t of Object.keys(TOKENS) as Token[]) out[t] = blend(this.from[t], this.to[t], k);
    return out;
  }

  /** Moves on. True while it still changes. */
  step(now: number): boolean {
    const passed = now - this.at;
    const mix = this.mix(now);
    for (const t of Object.keys(TOKENS) as Token[]) this.now[t] = text(mix[t]);
    const [a, b, k] = [this.lookFrom, this.lookTo, this.from ? 1 - (1 - Math.min(1, passed / THEME_FADE_MS)) ** 3 : 1];
    const lerp = (x: number, y: number) => x + (y - x) * k;
    this.look = {
      fill: [lerp(a.fill[0], b.fill[0]), lerp(a.fill[1], b.fill[1]), lerp(a.fill[2], b.fill[2])],
      glass: lerp(a.glass, b.glass),
      highlight: lerp(a.highlight, b.highlight),
      shadow: lerp(a.shadow, b.shadow),
    };
    if (passed >= THEME_FADE_MS) this.from = null;
    return !!this.from;
  }

  /** A colour partly faded in. */
  part(t: Token, k: number): string {
    const [r, g, b, a] = rgba(this.now[t]);
    return text([r, g, b, a * k]);
  }
}

const widths = new Map<string, number>();
/** Width of a line in Windows' font. Asking the core each frame would be slow. */
export function wide(s: string, size: number, weight: number): number {
  if (!s) return 0;
  const key = `${size}/${weight}/${s}`;
  let w = widths.get(key);
  if (w === undefined) {
    if (widths.size > 300) widths.clear();
    widths.set(key, (w = host().width(s, size, weight, true, true)));
  }
  return w;
}

const bars = new Map<string, NativePath>();
let barsAt = -1;

export class Quill extends Brush {
  override width(s: string, size: number, weight: number): number {
    return wide(s, size, weight);
  }

  override text(s: string, x: number, y: number, size: number, weight: number, color: string, most = 0): number {
    this.ctx.line(s, x, y, size, weight, color, most, true, true);
    const w = wide(s, size, weight);
    return most > 0 ? Math.min(w, most) : w;
  }

  /** An icon's inside instead of its lines. */
  solid(name: IconName, x: number, y: number, size: number, color: string): void {
    const c = this.ctx;
    c.save();
    c.translate(x - size / 2, y - size / 2);
    c.scale(size / 24, size / 24);
    c.fillStyle = color;
    c.fill(iconPath(name));
    c.restore();
  }

  /** The placeholder for something still loading: light passing over it. */
  shimmer(x: number, y: number, w: number, h: number, r: number, base: string, light: string): void {
    const c = this.ctx;
    this.box(x, y, w, h, r, base);
    if (this.calm) return;
    this.again(33);
    const at = x - w + ((this.now % 1400) / 1400) * w * 3;
    const g = c.createLinearGradient(at - w * 0.6, 0, at + w * 0.6, 0);
    g.addColorStop(0, base);
    g.addColorStop(0.5, light);
    g.addColorStop(1, base);
    c.fillStyle = g;
    if (barsAt !== epoch) {
      bars.clear();
      barsAt = epoch;
    }
    const key = `${x}/${y}/${w}/${h}/${r}`;
    let p = bars.get(key);
    if (!p) {
      p = new NativePath();
      p.roundRect(x, y, w, h, r);
      if (bars.size < 40) bars.set(key, p);
    }
    c.fill(p);
  }
}
