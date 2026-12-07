import { describe, expect, it } from "vitest";
import { chooseAction, chooseExpression, SLEEP_AFTER_SECONDS } from "./brain";
import { EFFORT_PROFILES } from "./effort";
import { PetEngine } from "./engine";
import { SPRINGS, createSpring, isSettled, kick, stepSpring } from "./spring";
import { EFFORT_LEVELS, type PetInputs } from "./types";

const base: PetInputs = {
  idleSeconds: 0,
  dragging: false,
  patLevel: 0,
  typingRate: 0,
  scrollVelocity: 0,
  agentStatus: "idle",
  effort: "medium",
  reducedMotion: false,
};

describe("spring", () => {
  it("settles on its target", () => {
    const s = createSpring(0, SPRINGS.body);
    s.target = 10;
    for (let i = 0; i < 300; i++) stepSpring(s, 1 / 60);
    expect(isSettled(s, 0.01)).toBe(true);
    expect(s.value).toBeCloseTo(10, 2);
  });

  it("stays stable with a huge frame gap", () => {
    const s = createSpring(0, SPRINGS.boing);
    kick(s, 500);
    stepSpring(s, 5);
    expect(Number.isFinite(s.value)).toBe(true);
    expect(Math.abs(s.value)).toBeLessThan(100);
  });
});

describe("effort profiles", () => {
  it("rise monotonically from low to max", () => {
    const p = EFFORT_LEVELS.map((e) => EFFORT_PROFILES[e]);
    for (let i = 1; i < p.length; i++) {
      expect(p[i]!.intensity).toBeGreaterThan(p[i - 1]!.intensity);
      expect(p[i]!.tempo).toBeGreaterThan(p[i - 1]!.tempo);
      expect(p[i]!.keysPerSecond).toBeGreaterThan(p[i - 1]!.keysPerSecond);
    }
  });
});

describe("brain priorities", () => {
  it("drag beats everything", () => {
    expect(chooseAction({ ...base, dragging: true, agentStatus: "needs-you", typingRate: 9 })).toBe("drag");
  });
  it("agent alerts beat typing", () => {
    expect(chooseAction({ ...base, agentStatus: "needs-you", typingRate: 9 })).toBe("needs-you");
  });
  it("typing beats agent work", () => {
    expect(chooseAction({ ...base, agentStatus: "writing", typingRate: 3 })).toBe("type");
  });
  it("sleeps only when idle long enough and no agent work", () => {
    expect(chooseAction({ ...base, idleSeconds: SLEEP_AFTER_SECONDS + 1 })).toBe("sleep");
    expect(chooseAction({ ...base, idleSeconds: SLEEP_AFTER_SECONDS + 1, agentStatus: "thinking" })).toBe("agent-work");
  });
  it("max effort work looks fierce", () => {
    expect(chooseExpression("agent-work", { effort: "max", typingRate: 0, patLevel: 0 }, false)).toBe("fierce");
  });
});

describe("engine", () => {
  it("pats melt the pet after enough strokes", () => {
    const e = new PetEngine();
    for (let i = 0; i < 4; i++) {
      e.stroke(10);
      e.stroke(-10);
    }
    const pose = e.tick(1 / 60);
    expect(pose.action).toBe("pat");
    expect(pose.expression).toBe("melt");
  });

  it("returns to idle a few seconds after done", () => {
    const e = new PetEngine();
    e.setAgent("done", "high");
    expect(e.tick(0.1).action).toBe("done");
    for (let i = 0; i < 8 * 60; i++) e.tick(1 / 60);
    expect(e.tick(1 / 60).action).toBe("idle");
  });

  it("violent shaking makes it dizzy", () => {
    const e = new PetEngine();
    e.dragStart();
    for (let i = 0; i < 8; i++) {
      e.dragMove(i % 2 ? 900 : -900);
      e.tick(0.05);
    }
    expect(e.tick(0.016).expression).toBe("dizzy");
  });

  it("performs a drink then returns to its normal action", () => {
    const e = new PetEngine();
    e.perform("drink", 5);
    const p = e.tick(0.1);
    expect(p.action).toBe("drink");
    expect(p.particles.some((x) => x.kind === "xp" && x.label === "+5 XP")).toBe(true);
    for (let i = 0; i < 4 * 60; i++) e.tick(1 / 60);
    expect(e.tick(1 / 60).action).toBe("idle");
  });

  it("dragging interrupts a performance", () => {
    const e = new PetEngine();
    e.perform("stretch");
    e.dragStart();
    expect(e.tick(0.05).action).toBe("drag");
  });

  it("caps particles", () => {
    const e = new PetEngine();
    e.setAgent("done", "max");
    for (let i = 0; i < 200; i++) e.key();
    expect(e.tick(0.016).particles.length).toBeLessThanOrEqual(41);
  });
});
