import { describe, expect, it } from "vitest";
import catalog from "../catalog.json";
import manifest from "../../../../assets/store/premium/manifest.json";
import { ITEM_ART } from "./art";
import { AURAS } from "./auras/effects";
import { FRIEND_KINDS } from "./friends/brain";
import { MOVES } from "./friends/moves";
import { FRIEND_ART } from "./friends/parts";
import { MOTIONS, reactionOf, triggerOf, type Ctx } from "./motion";

const items = catalog.items as { id: string; slot: string; price: number; minLevel: number; set?: string; reward?: boolean }[];
const ORIGINAL_31 = [
  "party_hat", "beanie", "flower_crown", "headphones", "crown", "wizard_hat", "pilot_helmet", "pirate_hat", "ninja_band",
  "round_glasses", "sunglasses", "eyepatch", "ninja_mask",
  "coffee", "wand", "lightsword", "cutlass", "shuriken",
  "cape", "wings", "jetpack",
  "kitten", "duckling", "owl", "robot", "parrot", "frog",
  "aura_arcane", "aura_stars", "aura_waves", "aura_moon",
];

describe("store catalog", () => {
  it("keeps every original id and adds ten per section", () => {
    const ids = items.map((i) => i.id);
    for (const id of ORIGINAL_31) expect(ids).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(61);
    const count = (slots: string[]) => items.filter((i) => slots.includes(i.slot)).length;
    expect(count(["head", "face", "hands", "back"])).toBe(31);
    expect(count(["friend"])).toBe(16);
    expect(count(["aura"])).toBe(14);
  });

  it("matches the manifest slot for every item", () => {
    for (const m of manifest.items) {
      const it = items.find((i) => i.id === m.id);
      expect(it, m.id).toBeDefined();
      expect(it!.slot).toBe(m.slot);
    }
  });

  it("keeps the four sets and their reward auras", () => {
    const sets = catalog.sets as Record<string, { items: string[]; aura: string }>;
    expect(Object.keys(sets).sort()).toEqual(["ninja", "pilot", "pirate", "wizard"]);
    for (const s of Object.values(sets)) {
      const aura = items.find((i) => i.id === s.aura)!;
      expect(aura.reward).toBe(true);
      expect(aura.price).toBe(0);
      for (const id of s.items) expect(items.some((i) => i.id === id)).toBe(true);
    }
    // New auras are coin purchases, not rewards.
    for (const i of items.filter((i) => i.slot === "aura" && !ORIGINAL_31.includes(i.id))) {
      expect(i.reward).toBeUndefined();
      expect(i.price).toBeGreaterThan(0);
    }
  });
});

describe("store art and motion", () => {
  it("has art and a motion brief for every item", () => {
    for (const i of items) {
      expect(ITEM_ART[i.id], i.id).toBeDefined();
      // Friends have minds of their own, auras are painted.
      if (i.slot === "friend") expect(FRIEND_KINDS[i.id] && MOVES[i.id] && FRIEND_ART[i.id], i.id).toBeDefined();
      else expect(MOTIONS[i.id], i.id).toBeDefined();
      if (i.slot === "aura") expect(AURAS[i.id], i.id).toBeDefined();
    }
    expect(ITEM_ART.fx_jet_exhaust?.nozzles?.length).toBe(2);
  });

  it("uses valid pivots, sizes and region rects", () => {
    for (const [id, a] of Object.entries(ITEM_ART)) {
      expect(a.aspect, id).toBeGreaterThan(0);
      expect(a.width, id).toBeGreaterThan(0);
      for (const n of a.pivot) expect(n >= 0 && n <= 1, id).toBe(true);
    }
    for (const [id, m] of Object.entries(MOTIONS)) {
      const rects = m.regions?.map((r) => r.rect) ?? [];
      for (const [u0, v0, u1, v1] of rects) {
        expect(u0 < u1 && v0 < v1 && u0 >= 0 && v1 <= 1, id).toBe(true);
      }
      for (let i = 0; i < rects.length; i++)
        for (let j = i + 1; j < rects.length; j++) {
          const [a, b] = [rects[i]!, rects[j]!];
          const overlap = Math.min(a[2], b[2]) > Math.max(a[0], b[0]) && Math.min(a[3], b[3]) > Math.max(a[1], b[1]);
          expect(overlap, `${id} regions overlap`).toBe(false);
        }
    }
  });

  it("returns home after every reaction and stays finite", () => {
    for (const [id, m] of Object.entries(MOTIONS)) {
      const samples = [0, 0.13, 0.5, 0.87, 1].map((p) => ({ t: 1.7, p, dv: 0, sleep: false, typing: false }) as Ctx);
      for (const c of samples) {
        const fx = m.move?.(c);
        for (const v of Object.values(fx ?? {})) expect(Number.isFinite(v), id).toBe(true);
        for (const s of m.sparks?.(c) ?? []) expect(Number.isFinite(s.u + s.v + s.o), id).toBe(true);
        for (const rg of m.regions ?? []) for (const v of Object.values(rg.move(c) ?? {})) expect(Number.isFinite(v), id).toBe(true);
      }
      if (!m.hold && m.move) {
        // The reaction part ends where it started (no snap back to idle).
        const end = m.move({ t: 0, p: 1, dv: 0, sleep: false, typing: false });
        const rest = m.move({ t: 0, p: null, dv: 0, sleep: false, typing: false });
        const close = (a = 0, b = 0) => Math.abs(a - b) < 0.05;
        const ok =
          close(end?.x, rest?.x) && close(end?.y, rest?.y) && close((((end?.r ?? 0) - (rest?.r ?? 0)) % 360) + 0, 0) &&
          close(end?.sx ?? 1, rest?.sx ?? 1) && close(end?.sy ?? 1, rest?.sy ?? 1);
        expect(ok, id).toBe(true);
      }
    }
  });
});

describe("reaction timing", () => {
  it("fires once on the matching action", () => {
    const hat = MOTIONS.party_hat!;
    const t = triggerOf("cheer", "idle", false);
    expect(reactionOf(hat, t, hat.dur! / 2, null)).toBeCloseTo(0.5);
    expect(reactionOf(hat, t, hat.dur! + 0.1, null)).toBeNull();
    expect(reactionOf(hat, triggerOf("pat", "idle", false), 0.1, null)).toBeNull();
  });

  it("plays on Store select, including for items with no live trigger", () => {
    expect(reactionOf(MOTIONS.party_hat, [], 5, MOTIONS.party_hat!.dur! / 2)).toBeCloseTo(0.5);
    expect(reactionOf(MOTIONS.party_hat, [], 5, MOTIONS.party_hat!.dur! + 0.1)).toBeNull();
  });

  it("rings when you are needed, and knows when it is reading", () => {
    expect(triggerOf("needs-you", "idle", false, "needs-you")).toContain("need");
    expect(triggerOf("agent-work", "idle", false, "reading")).toEqual(["work", "read"]);
  });

  it("keeps every worn item moving on its own, awake and undisturbed", () => {
    const at = (t: number) => ({ t, p: null, dv: 0, sleep: false, typing: false, status: null, held: false, night: false }) as Ctx;
    const worn = items.filter((i) => ["head", "face", "hands", "back"].includes(i.slot));
    for (const { id } of worn) {
      const m = MOTIONS[id]!;
      const look = (c: Ctx) => JSON.stringify([m.move?.(c), m.bend && [0.1, 0.5, 0.9].map((q) => m.bend!.at(c, q)), m.regions?.map((r) => r.move(c)), Object.values(m.pieces ?? {}).map((f) => f(c)), m.sparks?.(c), m.plume?.(c)]);
      expect(new Set([0.4, 0.7, 1.1, 1.5, 1.9, 2.2, 2.6, 3.3, 3.6, 4.1, 4.7, 5.2].map((t) => look(at(t)))).size, id).toBeGreaterThan(2);
      const pulled = { ...at(1.1), dv: 0.8, held: true };
      expect(look(pulled) !== look(at(1.1)) || ["shuriken", "aurora_visor", "ninja_mask", "eyepatch", "constellation_freckles", "headphones", "comet_clip", "flower_crown", "wand"].includes(id), `${id} trails when pulled`).toBe(true);
    }
  });

  it("lights the jetpack when it is lifted", () => {
    const at = { t: 1, p: null, dv: 0, sleep: false, typing: false } as Ctx;
    const burn = MOTIONS.jetpack!.plume!;
    expect(burn({ ...at, held: true })).toBeGreaterThan(0.6);
    expect(burn(at)).toBeGreaterThan(0);
    expect(burn({ ...at, sleep: true })).toBe(0);
  });

  it("detects drag release and agent typing", () => {
    expect(triggerOf("idle", "drag", false)).toContain("release");
    expect(triggerOf("agent-work", "idle", true)).toEqual(["work", "type"]);
  });

  it("holds sleep reactions while asleep", () => {
    const lantern = MOTIONS.pocket_lantern!;
    expect(reactionOf(lantern, triggerOf("sleep", "idle", false), 30, null)).toBe(1);
    expect(reactionOf(lantern, triggerOf("idle", "sleep", false), 30, null)).toBeNull();
  });
});
