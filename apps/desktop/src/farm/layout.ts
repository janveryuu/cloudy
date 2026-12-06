/**
 * Cloudy Farm stage geometry. Everything on the farm (plots, props, pet
 * waypoints) is placed in percent of the painted backdrop, so it tracks the
 * art through resize and cropping. Pure functions only: no React, no Tauri.
 */

/** Backdrop art size in px (assets/farm/cloud-garden-backdrop.png). */
export const ART_W = 1536;
export const ART_H = 1024;

export interface Pt {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Column centers and row bands (percent of the stage) for the 3×3 garden. */
const COL_X = [33, 50, 67] as const;
const ROW_TOP = [31.5, 48.8, 66.2] as const;
const ROW_H = 12.8;
/** Beds widen slightly toward the viewer, for a gentle sense of depth. */
const ROW_W = [13.2, 14, 14.8] as const;

export const PLOT_COUNT = 9;

export function plotRect(idx: number): Rect {
  const row = Math.floor(idx / 3);
  const col = idx % 3;
  const w = ROW_W[row]!;
  return { x: COL_X[col]! - w / 2, y: ROW_TOP[row]!, w, h: ROW_H };
}

export function plotCenter(idx: number): Pt {
  const r = plotRect(idx);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/**
 * Walkable lanes: vertical aisles beside each column and horizontal aisles
 * above, between and below the rows. Pets only travel along these, so they
 * never walk across a bed.
 */
export const LANE_X = [22.5, 41.5, 58.5, 77.5] as const;
export const LANE_Y = [29, 46.6, 63.9, 82.5] as const;

/** Where a pet stands to tend a plot: the aisle on its left, feet at the bed's front edge. */
export function workSpot(idx: number): Pt {
  const r = plotRect(idx);
  return { x: LANE_X[idx % 3]!, y: r.y + r.h - 1.2 };
}

/** Landmarks painted into the backdrop. */
export const SPOTS = {
  /** In front of the copper cloud well (pet faces left toward it). */
  well: { x: 19.5, y: 33 },
  /** The kiosk counter (pet faces right toward it). */
  stall: { x: 81, y: 33 },
  /** Where the market helper waits, beside the stall path. */
  helperHome: { x: 85, y: 45 },
  /** Bottom of the stone path, where the lead pet starts. */
  gate: { x: 50, y: 86 },
} satisfies Record<string, Pt>;

/** The well's pool and the stall, for ambient effects and anchored chips. */
export const WELL_POOL: Pt = { x: 13.6, y: 22.8 };
export const WELL_CHIP: Pt = { x: 21.5, y: 22.5 };
export const MARKET_CHIP: Pt = { x: 82, y: 22.5 };

const near = (a: number, b: number) => Math.abs(a - b) < 0.05;

function nearestLaneX(x: number): number {
  return LANE_X.reduce((best, lx) => (Math.abs(lx - x) < Math.abs(best - x) ? lx : best), LANE_X[0]);
}

/**
 * A path from `from` to `to` along the lanes: step onto the nearest aisle,
 * walk to the best cross aisle, along it, then down the target's aisle.
 * Returns the waypoints after `from`, ending at `to`.
 */
export function route(from: Pt, to: Pt): Pt[] {
  const fx = nearestLaneX(from.x);
  const tx = nearestLaneX(to.x);
  const pts: Pt[] = [];
  const push = (p: Pt) => {
    const last = pts[pts.length - 1] ?? from;
    if (near(last.x, p.x) && near(last.y, p.y)) return;
    pts.push(p);
  };
  if (near(fx, tx)) {
    push({ x: fx, y: from.y });
    push({ x: tx, y: to.y });
  } else {
    // Cross aisle that keeps the walk shortest (ties go to the one nearest the start).
    const ly = [...LANE_Y].sort(
      (a, b) => Math.abs(from.y - a) + Math.abs(to.y - a) - (Math.abs(from.y - b) + Math.abs(to.y - b)) || Math.abs(from.y - a) - Math.abs(from.y - b),
    )[0]!;
    push({ x: fx, y: from.y });
    push({ x: fx, y: ly });
    push({ x: tx, y: ly });
    push({ x: tx, y: to.y });
  }
  push(to);
  return pts;
}

/** Farm level that opens a plot. Mirrors `unlocked_plots` in farm.rs (4 at level 1, +1 per level). */
export function unlockLevel(idx: number): number {
  return Math.max(1, idx - 2);
}

// ------------------------------------------------------------ plot status

export interface CropInfo {
  id: string;
  name: string;
}

export interface PlotData {
  idx: number;
  unlocked: boolean;
  cropId: string | null;
  plantedAt: number | null;
  readyAt: number | null;
  watered: boolean;
}

export type PlotKind = "locked" | "empty" | "growing" | "ready";

export interface PlotStatus {
  kind: PlotKind;
  /** Visible tag text. */
  tag: string;
  /** Full description for assistive tech. */
  label: string;
  /** 0..1 growth. */
  progress: number;
  /** Growing and not yet watered, with water in the well. */
  canWater: boolean;
}

export function timeLeft(ms: number): string {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  if (m >= 60) return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 60)}h`;
  return `${m}m`;
}

export function plotStatus(p: PlotData, crop: CropInfo | undefined, now: number, water: number): PlotStatus {
  const n = p.idx + 1;
  if (!p.unlocked) {
    const lv = unlockLevel(p.idx);
    return { kind: "locked", tag: `Level ${lv}`, label: `Plot ${n}, locked. Opens at farm level ${lv}.`, progress: 0, canWater: false };
  }
  if (!p.cropId || !crop || p.readyAt == null || p.plantedAt == null) {
    return { kind: "empty", tag: "Plant", label: `Plot ${n}, empty. Plant a seed.`, progress: 0, canWater: false };
  }
  const total = Math.max(1, p.readyAt - p.plantedAt);
  const progress = Math.min(1, Math.max(0, (now - p.plantedAt) / total));
  if (p.readyAt <= now) {
    return { kind: "ready", tag: "Harvest", label: `Plot ${n}, ${crop.name} is ready. Harvest it.`, progress: 1, canWater: false };
  }
  const left = timeLeft(p.readyAt - now);
  if (p.watered) {
    return { kind: "growing", tag: left, label: `Plot ${n}, ${crop.name}, watered, ${left} left.`, progress, canWater: false };
  }
  if (water <= 0) {
    return { kind: "growing", tag: left, label: `Plot ${n}, ${crop.name}, ${left} left. The well is empty.`, progress, canWater: false };
  }
  return { kind: "growing", tag: `Water · ${left}`, label: `Plot ${n}, ${crop.name}, ${left} left. Water it to grow faster.`, progress, canWater: true };
}

// ---------------------------------------------------------- stage fitting

export interface StageBox {
  /** Viewport (the Farm pane) size in px. */
  vw: number;
  vh: number;
  /** Stage (the art) size and offset in px; offsets are ≤ 0 when cropped. */
  w: number;
  h: number;
  left: number;
  top: number;
}

/**
 * Cover the pane with the art like `object-fit: cover`, but never crop into
 * the garden: if covering would hide part of the playfield (x 20–80%,
 * y 24–90%), scale down until it fits and let the backdrop color show.
 */
export function fitStage(vw: number, vh: number): StageBox {
  const cover = Math.max(vw / ART_W, vh / ART_H);
  const fitPlayfield = Math.min(vw / (ART_W * 0.6), vh / (ART_H * 0.66));
  const s = Math.max(0.01, Math.min(cover, fitPlayfield));
  const w = ART_W * s;
  const h = ART_H * s;
  // Centered, then nudged so the (slightly low) playfield stays in view.
  // The playfield's near edge (lo) must not start above the pane, nor its far edge (hi) end below it.
  const keep = (start: number, view: number, size: number, lo: number, hi: number) => {
    const min = -size * lo;
    const max = view - size * hi;
    return min > max ? (min + max) / 2 : Math.min(max, Math.max(min, start));
  };
  return { vw, vh, w, h, left: keep((vw - w) / 2, vw, w, 0.2, 0.8), top: keep((vh - h) / 2, vh, h, 0.24, 0.9) };
}

/** Stage percent → pane px. */
export function toPane(box: StageBox, p: Pt): Pt {
  return { x: box.left + (p.x / 100) * box.w, y: box.top + (p.y / 100) * box.h };
}

/**
 * The well and market chips sit beside their landmarks when there is room.
 * On narrow panes (or when the landmarks are cropped) they move into a
 * compact row under the status bar.
 */
export function compactChips(box: StageBox): boolean {
  if (box.vw < 680) return true;
  const well = toPane(box, WELL_CHIP);
  const market = toPane(box, MARKET_CHIP);
  // The well chip starts at its anchor; the market chip is centered on it.
  // Chips are roughly 140 px wide; keep 12 px clear of the pane edges and
  // below the 64 px status bar.
  return well.x < 12 || well.x + 140 > box.vw / 2 || market.x + 70 + 12 > box.vw || well.y - 18 < 64;
}
