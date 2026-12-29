/**
 * macOS-style dock magnification.
 *
 * Icons near the cursor grow and rise on per-icon springs that run every
 * animation frame, so the motion stays smooth however often cursor events
 * arrive. Icon centres are measured at rest (spreading never feeds back into
 * the maths, like macOS). In the icons-only dock the slots widen too, so
 * neighbours make room; in the full bar an icon grows only into its own slot,
 * and search, music and stats never move.
 */

export type MagnifyLevel = "off" | "subtle" | "normal" | "large";

/** Peak scale per level. */
export const PEAK: Record<Exclude<MagnifyLevel, "off">, number> = { subtle: 1.32, normal: 1.58, large: 1.9 };
/** In the full bar a 28 px icon fills its 40 px slot at about 1.42×. */
export const BAR_PEAK = 1.42;
/** How far the swell reaches from the cursor, in icon slots. */
export const REACH_SLOTS = 3.1;
export const SLOT = 40;
export const ICON = 28;
/** How high a full-size swell lifts the icon (px per unit of extra scale). */
export const LIFT = 15;

/** "1" (older builds) and anything unknown mean the normal amount. */
export function readLevel(v: string | undefined): MagnifyLevel {
  if (v === "0" || v === "off") return "off";
  if (v === "subtle" || v === "large") return v;
  return "normal";
}

/**
 * Scale for an icon `d` px from the cursor: a raised cosine, flat at the
 * centre and easing to exactly 1 at the reach, so nothing pops at the edge.
 */
export function scaleAt(d: number, peak: number, reach = REACH_SLOTS * SLOT): number {
  const t = Math.min(1, Math.abs(d) / reach);
  return 1 + (peak - 1) * (0.5 + 0.5 * Math.cos(Math.PI * t));
}

/** How far above the bar a name floats: clear of the bulge and of the swollen icon. */
export function tipLift(peak: number, bulge: number): number {
  const top = (peak - 1) * (LIFT + ICON) - (48 - 10 - ICON);
  return Math.max(14 + bulge, top + 12);
}

/** Extra slot width for a scale, keeping the gap between icons constant. */
export function spreadFor(k: number): number {
  return Math.max(0, (k - 1) * ICON);
}

interface Item {
  el: HTMLElement;
  wrap: HTMLElement;
  /** Resting centre along the bar (logical px). */
  cx: number;
  k: number;
  v: number;
}

export const STIFF = 340;
export const DAMP = 31;

export class Magnifier {
  private items: Item[] = [];
  private x: number | null = null;
  private raf = 0;
  private last = 0;
  private peak = PEAK.normal;
  private spread = true;
  private onSpread: (() => void) | null = null;
  private onRest: (() => void) | null = null;

  /** `rest`: called once when every icon is back at rest. `spread`: on each frame the bar's width changes. */
  listen(rest: (() => void) | null, spread: (() => void) | null = null) {
    this.onRest = rest;
    this.onSpread = spread;
  }

  configure(level: MagnifyLevel, fullBar: boolean) {
    const peak = level === "off" ? 1 : Math.min(PEAK[level], fullBar ? BAR_PEAK : Infinity);
    this.peak = peak;
    this.spread = !fullBar;
    if (peak === 1) this.release();
  }

  get active(): boolean {
    return this.x !== null || this.raf !== 0;
  }

  /** Re-read the icons. `centre` gives an element's resting centre along the bar. */
  measure(els: HTMLElement[], centre: (wrap: HTMLElement) => number) {
    // Measuring while spread would read moved positions: keep the old centres until at rest.
    const resting = this.items.every((i) => Math.abs(i.k - 1) < 0.002);
    const prev = new Map(this.items.map((i) => [i.el, i]));
    this.items = els.map((el) => {
      const wrap = (el.closest("[data-mag-slot]") as HTMLElement | null) ?? el.parentElement!;
      const old = prev.get(el);
      return { el, wrap, cx: resting || !old ? centre(wrap) : old.cx, k: old?.k ?? 1, v: old?.v ?? 0 };
    });
  }

  /** Cursor along the bar (logical px), or null when it left. */
  point(x: number | null) {
    if (this.peak === 1) x = null;
    if (x === this.x) return;
    this.x = x;
    this.kick();
  }

  private kick() {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    let moving = false;
    let spreadChanged = false;
    for (const it of this.items) {
      const target = this.x === null ? 1 : scaleAt(this.x - it.cx, this.peak);
      // Semi-implicit Euler in small steps: stable at any frame rate.
      const steps = Math.ceil(dt / (1 / 240));
      const h = dt / steps;
      for (let s = 0; s < steps; s++) {
        const a = STIFF * (target - it.k) - DAMP * it.v;
        it.v += a * h;
        it.k += it.v * h;
      }
      if (Math.abs(target - it.k) < 0.0015 && Math.abs(it.v) < 0.002) {
        it.k = target;
        it.v = 0;
      } else {
        moving = true;
      }
      spreadChanged = this.apply(it) || spreadChanged;
    }
    if (spreadChanged) this.onSpread?.();
    if (moving) {
      this.raf = requestAnimationFrame(this.frame);
    } else {
      this.raf = 0;
      if (this.x === null) this.onRest?.();
    }
  };

  /** Write one icon's transform (and its slot width); true if the width changed. */
  private apply(it: Item): boolean {
    const k = it.k;
    it.el.style.transform = k === 1 ? "" : `translate3d(0, ${(-(k - 1) * LIFT).toFixed(2)}px, 0) scale(${k.toFixed(4)})`;
    it.el.style.willChange = k === 1 ? "" : "transform";
    if (!this.spread) return false;
    const w = k === 1 ? "" : `${(SLOT + spreadFor(k)).toFixed(1)}px`;
    if (it.wrap.style.minWidth === w) return false;
    it.wrap.style.minWidth = w;
    return true;
  }

  /** Back to rest at once (magnification switched off, or reduced motion). */
  release() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.x = null;
    for (const it of this.items) {
      it.k = 1;
      it.v = 0;
      it.el.style.transform = "";
      it.el.style.willChange = "";
      it.wrap.style.minWidth = "";
    }
  }

  dispose() {
    this.release();
    this.items = [];
  }
}
