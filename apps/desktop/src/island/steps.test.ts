import { describe, expect, it } from "vitest";
import { barScale, breath } from "./steps";

describe("resting island motion", () => {
  it("keeps the bars inside the pill", () => {
    for (let t = 0; t < 20; t += 0.16) {
      for (let bar = 0; bar < 4; bar++) {
        expect(barScale(t, bar)).toBeGreaterThanOrEqual(0.3);
        expect(barScale(t, bar)).toBeLessThanOrEqual(1);
      }
    }
  });
  it("breathes out and in once per period", () => {
    expect(breath(0, 3.6)).toBeCloseTo(0);
    expect(breath(1.8, 3.6)).toBeCloseTo(1);
    expect(breath(3.6, 3.6)).toBeCloseTo(0);
  });
});
