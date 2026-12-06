import { describe, expect, it } from "vitest";
import {
  LANE_X,
  LANE_Y,
  PLOT_COUNT,
  SPOTS,
  compactChips,
  fitStage,
  plotRect,
  plotStatus,
  route,
  timeLeft,
  toPane,
  unlockLevel,
  workSpot,
  type PlotData,
  type Pt,
} from "./layout";
import { ChoreQueue, wait } from "./chores";

const inside = (p: Pt, idx: number) => {
  const r = plotRect(idx);
  return p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
};

/** Sample every segment of a path and report any point inside a bed. */
function crossings(from: Pt, path: Pt[]): string[] {
  const hits: string[] = [];
  let a = from;
  for (const b of path) {
    for (let s = 0; s <= 40; s++) {
      const p = { x: a.x + ((b.x - a.x) * s) / 40, y: a.y + ((b.y - a.y) * s) / 40 };
      for (let i = 0; i < PLOT_COUNT; i++) if (inside(p, i)) hits.push(`bed ${i} at ${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    }
    a = b;
  }
  return hits;
}

describe("farm stage layout", () => {
  it("lays out nine separate beds", () => {
    for (let i = 0; i < PLOT_COUNT; i++) {
      for (let j = i + 1; j < PLOT_COUNT; j++) {
        const a = plotRect(i);
        const b = plotRect(j);
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap, `beds ${i} and ${j}`).toBe(false);
      }
    }
  });

  it("keeps the lanes out of the beds", () => {
    for (let i = 0; i < PLOT_COUNT; i++) {
      for (const x of LANE_X) for (let y = 25; y < 90; y += 0.5) expect(inside({ x, y }, i)).toBe(false);
      for (const y of LANE_Y) for (let x = 15; x < 85; x += 0.5) expect(inside({ x, y }, i)).toBe(false);
    }
  });

  it("routes pets between any two places without walking over a bed", () => {
    const places: Pt[] = [SPOTS.gate, SPOTS.well, SPOTS.stall, SPOTS.helperHome, ...Array.from({ length: PLOT_COUNT }, (_, i) => workSpot(i))];
    for (const from of places) {
      for (const to of places) {
        const path = route(from, to);
        expect(crossings(from, path)).toEqual([]);
        const end = path[path.length - 1] ?? from;
        expect(end).toEqual(to);
        // Every leg is straight along one axis, except the short step onto a landmark.
        let a = from;
        for (const b of path) {
          const diagonal = Math.abs(a.x - b.x) > 0.05 && Math.abs(a.y - b.y) > 0.05;
          expect(diagonal, `diagonal leg ${JSON.stringify(a)} → ${JSON.stringify(b)}`).toBe(false);
          a = b;
        }
      }
    }
  });

  it("opens plots like farm.rs: four at level 1, one more per level", () => {
    for (let level = 1; level <= 8; level++) {
      const open = Array.from({ length: PLOT_COUNT }, (_, i) => i).filter((i) => unlockLevel(i) <= level).length;
      expect(open).toBe(Math.min(3 + level, PLOT_COUNT));
    }
  });

  it("covers the pane but never crops into the garden", () => {
    for (const [vw, vh] of [
      [956, 776],
      [676, 616],
      [1400, 600],
      [600, 900],
    ] as const) {
      const box = fitStage(vw, vh);
      const tl = toPane(box, { x: 20, y: 24 });
      const br = toPane(box, { x: 80, y: 90 });
      expect(tl.x).toBeGreaterThanOrEqual(-0.5);
      expect(tl.y).toBeGreaterThanOrEqual(-0.5);
      expect(br.x).toBeLessThanOrEqual(vw + 0.5);
      expect(br.y).toBeLessThanOrEqual(vh + 0.5);
    }
  });

  it("fills ordinary panes edge to edge, centered like object-fit: cover", () => {
    for (const [vw, vh] of [
      [956, 776],
      [676, 616],
      [1200, 800],
    ] as const) {
      const box = fitStage(vw, vh);
      expect(box.left).toBeCloseTo((vw - box.w) / 2, 5);
      expect(box.top).toBeCloseTo((vh - box.h) / 2, 5);
      expect(box.left).toBeLessThanOrEqual(0);
      expect(box.top).toBeLessThanOrEqual(0);
      expect(box.left + box.w).toBeGreaterThanOrEqual(vw);
      expect(box.top + box.h).toBeGreaterThanOrEqual(vh);
    }
  });

  it("anchors the well and market chips on roomy panes and tucks them away on narrow ones", () => {
    // Home at 1240×800 leaves the Farm pane about 956×776; at the 960×640 minimum about 676×616.
    expect(compactChips(fitStage(956, 776))).toBe(false);
    expect(compactChips(fitStage(676, 616))).toBe(true);
  });
});

describe("plot status", () => {
  const crop = { id: "carrot", name: "Carrot" };
  const base: PlotData = { idx: 0, unlocked: true, cropId: null, plantedAt: null, readyAt: null, watered: false };

  it("labels every state without relying on color or hover", () => {
    expect(plotStatus({ ...base, idx: 6, unlocked: false }, undefined, 0, 6)).toMatchObject({ kind: "locked", tag: "Level 4" });
    expect(plotStatus(base, undefined, 0, 6)).toMatchObject({ kind: "empty", tag: "Plant" });
    const growing = { ...base, cropId: "carrot", plantedAt: 0, readyAt: 60 * 60_000 };
    expect(plotStatus(growing, crop, 44 * 60_000, 6)).toMatchObject({ kind: "growing", tag: "Water · 16m", canWater: true });
    expect(plotStatus({ ...growing, watered: true }, crop, 44 * 60_000, 6)).toMatchObject({ tag: "16m", canWater: false });
    expect(plotStatus(growing, crop, 44 * 60_000, 0)).toMatchObject({ tag: "16m", canWater: false });
    expect(plotStatus(growing, crop, 44 * 60_000, 0).label).toContain("well is empty");
    expect(plotStatus(growing, crop, 60 * 60_000, 6)).toMatchObject({ kind: "ready", tag: "Harvest", progress: 1 });
  });

  it("formats time left", () => {
    expect(timeLeft(30_000)).toBe("1m");
    expect(timeLeft(16 * 60_000)).toBe("16m");
    expect(timeLeft(125 * 60_000)).toBe("2h 5m");
    expect(timeLeft(-5)).toBe("1m");
    expect(timeLeft(60 * 60_000)).toBe("1h");
  });
});

describe("chore queue", () => {
  it("is bounded", () => {
    const q = new ChoreQueue(2);
    expect(q.push({ kind: "water", idx: 0 })).toBe(true);
    expect(q.push({ kind: "water", idx: 1 })).toBe(true);
    expect(q.push({ kind: "water", idx: 2 })).toBe(false);
    expect(q.size).toBe(2);
  });

  it("drops ambient wandering for real work, and never queues ambient behind work", () => {
    const q = new ChoreQueue(4);
    expect(q.push({ kind: "rest" })).toBe(true);
    expect(q.push({ kind: "plant", idx: 0, cropId: "carrot" })).toBe(true);
    expect(q.size).toBe(1);
    expect(q.push({ kind: "check", idx: 1 })).toBe(false);
    expect(q.shift()).toEqual({ kind: "plant", idx: 0, cropId: "carrot" });
  });

  it("wait resolves early when aborted", async () => {
    const ac = new AbortController();
    const t0 = Date.now();
    const p = wait(5_000, ac.signal);
    ac.abort();
    await p;
    expect(Date.now() - t0).toBeLessThan(1_000);
  });
});
