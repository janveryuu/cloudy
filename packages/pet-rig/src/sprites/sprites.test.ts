import { describe, expect, it } from "vitest";
import { PetEngine, type LabAction } from "../engine";
import { SPRITES } from "./data";
import { CLASSIC_LOOKS, LOOKS, RIGS, lookFor } from "./looks";
import { anchorsOf, motionOf } from "./SpritePet";

describe("looks", () => {
  it("maps each agent pet to its look", () => {
    expect(lookFor("cloudy")).toBe("tangerine");
    expect(lookFor("nova")).toBe("axolotl");
    expect(lookFor("puff")).toBe("bunny");
  });

  it("gives an older Mochi save without a Classic pick the Vanilla Bun", () => {
    expect(lookFor("mochi")).toBe("vanilla");
    expect(lookFor("mochi", null)).toBe("vanilla");
    expect(lookFor("mochi", "")).toBe("vanilla");
    expect(lookFor("mochi", "axolotl")).toBe("vanilla");
  });

  it("uses the saved Classic look", () => {
    for (const c of CLASSIC_LOOKS) expect(lookFor("mochi", c)).toBe(c);
  });

  it("ignores the Classic pick for agent pets", () => {
    expect(lookFor("cloudy", "seal")).toBe("tangerine");
  });
});

describe("sprite sheets", () => {
  it("exist for every look with eyes and a mouth", () => {
    for (const l of LOOKS) {
      const s = SPRITES[l]!;
      expect(s, l).toBeDefined();
      for (const p of ["body", "eyeL", "eyeR", "mouth"]) expect(s.parts[p], `${l}.${p}`).toBeDefined();
      for (const p of Object.values(s.parts)) expect(p.src.startsWith("data:image/png;base64,")).toBe(true);
    }
  });

  it("rest on the floor and fit the pet frame", () => {
    for (const l of LOOKS) {
      const b = anchorsOf(l).box;
      expect(b.y + b.h, l).toBeCloseTo(8, 2);
      expect(b.w, l).toBeLessThanOrEqual(26.01);
      expect(b.h, l).toBeLessThanOrEqual(19.51);
    }
  });

  it("every rigged part has art and a matching draw slot", () => {
    for (const l of LOOKS) {
      const rig = RIGS[l];
      const s = SPRITES[l]!;
      for (const name of rig.order) if (name !== "face") expect(s.parts[name], `${l}.${name}`).toBeDefined();
      for (const name of Object.keys(s.parts)) {
        if (name.startsWith("eye") || name === "mouth") continue;
        expect(rig.order, `${l} draws ${name}`).toContain(name);
      }
    }
  });
});

describe("motion", () => {
  const actions: (LabAction | null)[] = [null, "drag", "type", "play", "bored", "sleep"];

  it("holds each Pet Lab action", () => {
    const expected: Record<LabAction, string> = { drag: "drag", type: "type", play: "pat", bored: "idle", sleep: "sleep" };
    for (const a of actions) {
      if (!a) continue;
      const e = new PetEngine();
      e.setLab(a);
      let pose = e.tick(0.016);
      for (let i = 0; i < 60; i++) pose = e.tick(1 / 30);
      expect(pose.action, a).toBe(expected[a]);
      if (a === "bored") expect(pose.bored).toBeGreaterThan(0.9);
    }
  });

  it("releasing a held drag lets the pet settle", () => {
    const e = new PetEngine();
    e.setLab("drag");
    e.tick(0.1);
    e.setLab(null);
    expect(e.tick(0.1).action).not.toBe("drag");
  });

  it("produces finite transforms for every pet in every action", () => {
    for (const l of LOOKS) {
      for (const a of actions) {
        const e = new PetEngine();
        e.setLab(a);
        for (let i = 0; i < 40; i++) {
          const x = RIGS[l].motion(motionOf(e.tick(1 / 20)));
          for (const xf of Object.values(x)) {
            for (const v of Object.values(xf)) expect(Number.isFinite(v), `${l} ${a}`).toBe(true);
          }
        }
      }
    }
  });

  it("reduced motion softens body motion", () => {
    const e = new PetEngine();
    e.reducedMotion = true;
    e.setLab("play");
    for (let i = 0; i < 10; i++) e.tick(0.05);
    const m = motionOf(e.tick(0.05));
    expect(m.amp).toBeLessThan(1);
  });
});
