import { describe, expect, it } from "vitest";
import catalog from "../catalog.json";
import { LOOKS, type PetLook } from "../sprites/looks";
import { anchorsOf, sheetOf } from "../sprites/SpritePet";
import { ITEM_ART } from "./art";
import { FITS, fitItem, headOf, heldScale, type Placed } from "./fit";
import masks from "./masks.json";

// Every worn item on every pet, checked against the item's real outline
// (masks.json) and the pet's real skull (heads.ts).
const MASKS = masks as Record<string, string[]>;
const worn = (catalog.items as { id: string; slot: string }[]).filter((i) => ["head", "face", "back"].includes(i.slot)).map((i) => i.id);
const held = catalog.items.filter((i) => i.slot === "hands").map((i) => i.id);
const pairs = Object.keys(FITS).flatMap((id) => LOOKS.map((look) => [id, look] as const));

const partsOf = (id: string, look: PetLook) => fitItem(id, ITEM_ART[id]!, look, sheetOf(look), anchorsOf(look).box)!;

/** Is there item at (x, y), in pet units? */
function inked(id: string, p: Placed, x: number, y: number): boolean {
  const u = (x - p.L) / p.w;
  const v = (y - p.T) / p.h;
  if (u < 0 || v < 0 || u >= 1 || v >= 1) return false;
  if (p.clip && (u < p.clip[0] || v < p.clip[1] || u > p.clip[2] || v > p.clip[3])) return false;
  const m = MASKS[id]!;
  const row = m[Math.floor(v * m.length)]!;
  return row[Math.floor(u * row.length)] === "1";
}
/** Share of a box covered by the item's visible (not behind) parts. */
function covered(id: string, parts: Placed[], x0: number, y0: number, x1: number, y1: number): number {
  let n = 0;
  const N = 14;
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const [x, y] = [x0 + ((i + 0.5) / N) * (x1 - x0), y0 + ((j + 0.5) / N) * (y1 - y0)];
      if (parts.some((p) => p.layer !== "behind" && inked(id, p, x, y))) n++;
    }
  return n / (N * N);
}

describe("worn items fit every pet", () => {
  it("has an outline for every head, face and back item", () => {
    for (const id of worn) expect(MASKS[id], id).toBeDefined();
  });

  it.each(pairs)("%s on %s keeps both eyes clear", (id, look) => {
    const { eyes } = headOf(look, sheetOf(look));
    const parts = partsOf(id, look);
    const half = eyes.midL - eyes.L;
    // The mask may brush the lower lid of a tall eye.
    const limit = id === "ninja_mask" ? 0.3 : 0.06;
    expect(covered(id, parts, eyes.L, eyes.T, eyes.L + half * 2, eyes.B)).toBeLessThanOrEqual(limit);
    expect(covered(id, parts, eyes.R - half * 2, eyes.T, eyes.R, eyes.B)).toBeLessThanOrEqual(limit);
  });

  it.each(held.flatMap((id) => LOOKS.map((look) => [id, look] as const)))("%s held by %s keeps both eyes clear", (id, look) => {
    const { eyes } = headOf(look, sheetOf(look));
    const { hand } = anchorsOf(look);
    const art = ITEM_ART[id]!;
    const w = art.width * heldScale(look);
    const h = w * art.aspect;
    const [ox, oy] = art.offset ?? [0, 0];
    const at: Placed[] = [{ L: hand.x + ox - art.pivot[0] * w, T: hand.y + oy - art.pivot[1] * h, w, h, layer: "front" }];
    const half = eyes.midL - eyes.L;
    expect(covered(id, at, eyes.L, eyes.T, eyes.L + half * 2, eyes.B)).toBeLessThanOrEqual(0.06);
    expect(covered(id, at, eyes.R - half * 2, eyes.T, eyes.R, eyes.B)).toBeLessThanOrEqual(0.06);
  });

  const seated = pairs.filter(([id]) => ["top", "brim", "wrap", "drape", "strap", "headphones"].includes(FITS[id]!.kind));
  it.each(seated)("%s on %s rests on the head", (id, look) => {
    const head = headOf(look, sheetOf(look));
    const parts = partsOf(id, look);
    // Somewhere the item overlaps the skull, and no gap opens above the crown.
    const mid = (head.at(head.top + 1)[0] + head.at(head.top + 1)[1]) / 2;
    let lowest = -Infinity;
    for (let y = head.top - 26; y < 8; y += 0.1) if (parts.some((p) => inked(id, p, mid, y)) && y < head.eyes.T) lowest = y;
    expect(lowest).toBeGreaterThan(head.top - 0.4);
    // It spans a fair part of the head and doesn't dwarf it.
    const [l, r] = head.at(head.eyes.T);
    const width = Math.max(...parts.map((p) => p.L + p.w)) - Math.min(...parts.map((p) => p.L));
    expect(width).toBeGreaterThan((r - l) * 0.35);
    expect(width).toBeLessThan((r - l) * 2.15);
  });

  const packs = pairs.filter(([id]) => ["pack", "cape"].includes(FITS[id]!.kind));
  it.each(packs)("%s on %s shows on both sides", (id, look) => {
    const head = headOf(look, sheetOf(look));
    const { box } = anchorsOf(look);
    const parts = partsOf(id, look);
    let [left, right] = [0, 0];
    for (let y = -20; y < 9; y += 0.3) {
      // The pet's own outline: skull down to the neck, body below it, nothing above the crown.
      const [l, r] = y < head.top ? [head.eyes.mid, head.eyes.mid] : y < head.neck ? head.at(y) : [box.x + box.w * 0.1, box.x + box.w * 0.9];
      for (let x = -32; x < 32; x += 0.3) if ((x < l || x > r) && parts.some((p) => inked(id, p, x, y))) (x < l ? left++ : right++);
    }
    expect(left * 0.09).toBeGreaterThan(8);
    expect(right * 0.09).toBeGreaterThan(8);
  });

  it.each(pairs)("%s on %s stays inside the pet window", (id, look) => {
    for (const p of partsOf(id, look)) {
      expect(p.T).toBeGreaterThan(-36);
      expect(p.L).toBeGreaterThan(-34);
      expect(p.L + p.w).toBeLessThan(34);
      for (const n of [p.L, p.T, p.w, p.h]) expect(Number.isFinite(n)).toBe(true);
      expect(p.w * p.h).toBeGreaterThan(0);
    }
  });
});
