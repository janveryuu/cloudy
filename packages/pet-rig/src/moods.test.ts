import { describe, expect, it } from "vitest";
import { SLEEP_AFTER_SECONDS } from "./brain";
import { PetEngine, YAWN_SECONDS } from "./engine";

const FRAME = 1 / 60;

function run(e: PetEngine, seconds: number) {
  let pose = e.tick(0);
  for (let t = 0; t < seconds; t += FRAME) pose = e.tick(FRAME);
  return pose;
}

describe("moods", () => {
  it("an idle pet fidgets instead of freezing", () => {
    const e = new PetEngine();
    const tilts: number[] = [];
    const looks: number[] = [];
    e.tick(0);
    for (let t = 0; t < 40; t += FRAME) {
      const p = e.tick(FRAME);
      expect(p.action).toBe("idle");
      tilts.push(Math.abs(p.tilt));
      looks.push(Math.abs(p.lookX) + Math.abs(p.lookY));
    }
    // Over 40 s of nothing, it shifts its weight or glances around at least once.
    expect(Math.max(...tilts) > 1 || Math.max(...looks) > 0.2).toBe(true);
  });

  it("follows a moving cursor rather than looking around", () => {
    const e = new PetEngine();
    run(e, 1);
    for (let i = 0; i < 300; i++) {
      e.look(0.9, (i % 2) * 0.1);
      e.tick(FRAME);
    }
    expect(e.tick(FRAME).lookX).toBeGreaterThan(0.7);
  });

  it("yawns before it sleeps, then settles down", () => {
    const e = new PetEngine();
    e.setLab("sleep");
    const start = run(e, 0.6);
    expect(start.action).toBe("sleep");
    expect(start.expression).toBe("surprised"); // mouth open mid-yawn
    expect(start.eyeOpen).toBeLessThan(0.5);
    expect(start.squashY).toBeLessThan(1); // stretched tall
    const asleep = run(e, YAWN_SECONDS + 3);
    expect(asleep.expression).toBe("sleepy");
    expect(asleep.bob).toBeGreaterThan(0.8);
    expect(asleep.particles.some((p) => p.kind === "zzz")).toBe(true);
    expect(SLEEP_AFTER_SECONDS).toBeGreaterThan(YAWN_SECONDS);
  });

  it("looks startled when picked up, and lands harder from a faster drop", () => {
    const land = (vy: number) => {
      const e = new PetEngine();
      run(e, 0.5);
      e.dragStart();
      const picked = e.tick(FRAME);
      expect(picked.action).toBe("drag");
      expect(picked.expression).toBe("surprised");
      e.dragMove(0, vy);
      run(e, 0.5);
      e.dragEnd();
      let maxSquash = 0;
      for (let i = 0; i < 20; i++) maxSquash = Math.max(maxSquash, e.tick(FRAME).squashY);
      return maxSquash;
    };
    expect(land(1400)).toBeGreaterThan(land(0));
  });

  it("waves when work is done, then rests", () => {
    const e = new PetEngine();
    run(e, 0.5);
    e.setAgent("done", "medium");
    let wave = 0;
    for (let t = 0; t < 1.5; t += FRAME) wave = Math.max(wave, ...e.tick(FRAME).arms);
    expect(wave).toBeGreaterThan(0.8);
    const later = run(e, 2);
    expect(later.action).toBe("done");
    expect(Math.max(...later.arms)).toBeLessThan(0.3);
  });

  it("an error reads as sad and droopy, not as needing you", () => {
    const e = new PetEngine();
    run(e, 0.5);
    e.setAgent("error", "medium");
    const early = run(e, 0.5);
    expect(early.expression).toBe("sad");
    expect(early.particles.some((p) => p.kind === "sweat")).toBe(true);
    const later = run(e, 2);
    expect(later.bob).toBeGreaterThan(0.8); // slumped
    expect(later.lookY).toBeGreaterThan(0.4); // eyes on its feet
    expect(later.bell).toBe(0);

    const n = new PetEngine();
    run(n, 0.5);
    n.setAgent("needs-you", "medium");
    expect(run(n, 0.5).expression).toBe("surprised");
  });

  it("wakes up with a double blink", () => {
    const e = new PetEngine();
    e.setLab("sleep");
    run(e, YAWN_SECONDS + 2);
    e.setLab(null);
    let closed = false;
    for (let i = 0; i < 10; i++) if (e.tick(FRAME).eyeOpen < 0.5) closed = true;
    expect(closed).toBe(true);
  });
});
