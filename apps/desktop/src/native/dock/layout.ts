import { ICON, SLOT, spreadFor } from "../../dock/magnify";

/** Where everything on the bar goes, laid out as dock.css and DockWindow.tsx do. */

export const BAR_H = 48;
export const BOTTOM_GAP = 8;
const PAD = 6;
const GAP = 4;
export const ITEM_H = 36;
export { ICON, SLOT };
/** Slots shorter than this are on their way in or out. */
export const MUSIC_W = 236;
export const SEARCH_W = 176;

export interface Room {
  x: number;
  w: number;
}

/** One app: 0 gone .. 1 fully here, and how much the cursor swells it. */
export interface SlotSize {
  id: string;
  here: number;
  k: number;
}

export interface Plan {
  start: number;
  pinned: readonly SlotSize[];
  running: readonly SlotSize[];
  more: boolean;
  /** Nothing: icons only. */
  bar: null | {
    /** 0 gone .. 1 fully here. */
    music: number;
    weather: number;
    stats: readonly { id: string; w: number }[];
    net: boolean;
  };
  /** Icons only: neighbours make room for a swollen icon. */
  spread: boolean;
  mirrored: boolean;
}

export interface Layout {
  x0: number;
  x1: number;
  at: Map<string, Room>;
}

export function layOut(plan: Plan, width: number): Layout {
  const at = new Map<string, Room>();
  let x = PAD;
  let first = true;
  const put = (id: string, w: number, before = 0, after = 0) => {
    x += (first ? 0 : GAP) + before;
    first = false;
    at.set(id, { x, w });
    x += w + after;
  };
  const group = (id: string, slots: readonly SlotSize[]) => {
    put(id, 0);
    const from = x;
    for (const s of slots) {
      const w = SLOT * Math.max(0, s.here) + (plan.spread ? spreadFor(s.k) : 0);
      at.set(`app:${s.id}`, { x, w });
      x += w;
    }
    at.set(id, { x: from, w: x - from });
  };
  put("start", plan.start, 2, 2);
  group("pinned", plan.pinned);
  group("running", plan.running);
  if (plan.more) put("more", SLOT);
  put("divider", 1, 4, 4);
  const b = plan.bar;
  if (b) {
    put("search", SEARCH_W);
    // Its gaps grow along with it, so nothing jumps when it is gone.
    if (b.music > 0) put("music", MUSIC_W * b.music, b.music * (GAP + 4) - GAP);
    if (b.weather > 0) put("weather", b.weather, 4);
    b.stats.forEach((s, i) => put(s.id, s.w, i === 0 ? 4 : 0));
    if (b.net) put("net", 28);
    put("tray", 28);
    put("clock", 76);
    put("desktop", 12);
  } else put("tray", 28);
  const all = x + PAD;
  const x0 = (width - all) / 2;
  for (const r of at.values()) r.x = x0 + (plan.mirrored ? all - r.x - r.w : r.x);
  return { x0, x1: x0 + all, at };
}
