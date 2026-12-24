import { describe, expect, it } from "vitest";
import { friendFor } from "../../Accessories";
import { CLASSIC_LOOKS } from "../../sprites/looks";
import type { PetKind } from "../../types";
import { FRIEND_KINDS, FriendBrain, type FriendPose, type FriendWorld } from "./brain";
import { MOVES } from "./moves";
import { FRIEND_ART } from "./parts";

const IDS = Object.keys(FRIEND_KINDS);
const PETS: [PetKind, string?][] = [["cloudy"], ["nova"], ["puff"], ...CLASSIC_LOOKS.map((c): [PetKind, string] => ["mochi", c])];

/** Repeatable dice. */
const dice = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const calm: FriendWorld = { action: "idle", status: null, typing: false, pull: 0, cursor: { x: 90, y: 0 }, cursorAge: 99, energy: 0.2 };

function live(id: string, seconds: number, world: (t: number) => FriendWorld, pet = PETS[0]!, seed = 7): { frames: FriendPose[]; reach: number; home: number } {
  const spot = friendFor({ equipped: [id], kind: pet[0], classic: pet[1] })!;
  const brain = new FriendBrain(id, spot.home, spot.reach, spot.half, dice(seed));
  const frames: FriendPose[] = [];
  for (let i = 0; i < seconds * 30; i++) frames.push(brain.step(1 / 30, i / 30, world(i / 30)));
  return { frames, reach: spot.reach, home: spot.home };
}

const DAY: FriendWorld[] = [
  calm,
  { ...calm, action: "agent-work", status: "writing", typing: true, energy: 0.9 },
  { ...calm, action: "done", energy: 0.8 },
  { ...calm, action: "needs-you", status: "needs-you" },
  { ...calm, action: "drag", pull: 0.9 },
  { ...calm, cursor: { x: -30, y: 2 }, cursorAge: 0 },
  { ...calm, action: "sleep", energy: 0 },
  { ...calm, action: "pat" },
];

describe.each(IDS)("friend %s", (id) => {
  it("moves only parts it has, by finite amounts, in everything it does", () => {
    const names = new Set(FRIEND_ART[id]!.parts.map((p) => p.n));
    for (const p of FRIEND_ART[id]!.parts) if (p.on) expect(names.has(p.on), p.n).toBe(true);
    const { frames } = live(id, 64, (t) => DAY[Math.floor(t / 4) % DAY.length]!);
    for (const f of frames) {
      const m = MOVES[id]!(f);
      for (const part of [...Object.keys(m.parts ?? {}), ...Object.keys(m.bends ?? {})]) expect(names.has(part), part).toBe(true);
      const numbers = [f.x, f.y, f.face, f.eye, ...Object.values(m.root ?? {}), ...Object.values(m.parts ?? {}).flatMap((x) => Object.values(x ?? {})), ...(m.sparks ?? []).flatMap((s) => [s.u, s.v, s.dx ?? 0, s.dy ?? 0, s.o, s.s ?? 1])];
      expect(numbers.every(Number.isFinite)).toBe(true);
      expect(Math.abs(f.face)).toBeGreaterThan(0.1);
    }
  });

  it("is never still, even when nothing happens", () => {
    const { frames } = live(id, 6, () => calm);
    const look = (f: FriendPose) => JSON.stringify(MOVES[id]!(f), (_, v: unknown) => (typeof v === "number" ? Math.round(v * 100) / 100 : v));
    expect(new Set(frames.filter((_, i) => i % 10 === 0).map(look)).size).toBeGreaterThan(8);
  });

  it("stays on the stage and never settles out of sight behind any pet", () => {
    for (const pet of PETS) {
      const { frames, reach } = live(id, 150, () => calm, pet);
      const hidden = frames.find((f) => (f.act === "sit" || f.act === "watch") && Math.abs(f.x) < reach - 0.01);
      expect(hidden, pet.join()).toBeUndefined();
      expect(frames.find((f) => Math.abs(f.x) > 34 || f.y < -26), pet.join()).toBeUndefined();
      // Gets about: strolls, and shows its party piece.
      expect(frames.some((f) => f.act === "walk")).toBe(true);
      expect(frames.some((f) => f.act === "play")).toBe(true);
    }
  });

  it("does what the moment asks", () => {
    const then = (w: Partial<FriendWorld>, s = 6) => live(id, 3 + s, (t) => (t < 3 ? calm : { ...calm, ...w })).frames;
    expect(then({ action: "done" }, 1).at(-1)!.act).toBe("jump");
    expect(then({ action: "needs-you", status: "needs-you" }).at(-1)!.act).toBe("alert");
    const asleep = then({ action: "sleep" }, 40).at(-1)!;
    expect(asleep.act).toBe("sleep");
    expect(asleep.eye).toBeLessThan(0.05);
    // Pulled right, it trails off to the left, and comes back.
    const { frames, home } = live(id, 9, (t) => ({ ...calm, ...(t > 1 && t < 4 ? { action: "drag" as const, pull: 1 } : {}) }));
    expect(Math.min(...frames.slice(60, 120).map((f) => f.x))).toBeLessThan(home - 1);
  });

  it("walks without jumping", () => {
    const { frames } = live(id, 120, () => calm);
    const jump = frames.slice(1).find((b, i) => Math.hypot(frames[i]!.x - b.x, frames[i]!.y - b.y) > 2.2);
    expect(jump).toBeUndefined();
  });
});

it("hunters pounce when the cursor comes near", () => {
  for (const id of ["kitten", "friend_fox"]) expect(live(id, 8, (t) => ({ ...calm, cursor: { x: -26, y: 3 }, cursorAge: t % 1 })).frames.some((f) => f.act === "pounce")).toBe(true);
});
