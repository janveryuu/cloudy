import { describe, expect, it } from "vitest";
import { beatAt } from "./SunsetScene";

describe("splash hop", () => {
  it("never jumps between frames, however long loading takes", () => {
    let prev = beatAt(0.001);
    for (let t = 0.001; t < 8; t += 1 / 240) {
      const b = beatAt(t);
      expect(Math.abs(b.air - prev.air)).toBeLessThan(0.05);
      expect(Math.abs(b.travel - prev.travel)).toBeLessThan(0.05);
      expect(b.travel).toBeGreaterThanOrEqual(prev.travel - 1e-9);
      prev = b;
    }
  });

  it("stands on a cloud whenever it is down", () => {
    for (let t = 0; t < 6; t += 0.01) {
      const b = beatAt(t);
      if (b.landed) expect(Number.isInteger(b.travel)).toBe(true);
      expect(b.air).toBeGreaterThanOrEqual(0);
    }
  });
});
