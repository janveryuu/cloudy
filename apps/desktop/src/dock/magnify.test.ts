import { describe, expect, it } from "vitest";
import { BAR_PEAK, ICON, PEAK, readLevel, REACH_SLOTS, scaleAt, SLOT, spreadFor, tipLift } from "./magnify";

describe("dock magnification", () => {
  it("peaks under the cursor and eases to exactly 1 at the reach", () => {
    expect(scaleAt(0, 1.6)).toBeCloseTo(1.6);
    expect(scaleAt(REACH_SLOTS * SLOT, 1.6)).toBe(1);
    expect(scaleAt(999, 1.6)).toBe(1);
    // Symmetric, and always shrinking with distance.
    expect(scaleAt(-30, 1.6)).toBeCloseTo(scaleAt(30, 1.6));
    let prev = Infinity;
    for (let d = 0; d <= REACH_SLOTS * SLOT; d += 5) {
      const k = scaleAt(d, 1.6);
      expect(k).toBeLessThanOrEqual(prev);
      prev = k;
    }
  });

  it("keeps a constant gap between icons as they spread", () => {
    for (const k of [1, 1.2, 1.58, 1.9]) expect(SLOT + spreadFor(k) - ICON * k).toBeCloseTo(SLOT - ICON);
    expect(spreadFor(0.9)).toBe(0);
  });

  it("in the full bar an icon grows only into its own slot", () => {
    expect(ICON * BAR_PEAK).toBeLessThanOrEqual(SLOT);
  });

  it("reads old and new settings", () => {
    expect(readLevel("0")).toBe("off");
    expect(readLevel("1")).toBe("normal");
    expect(readLevel(undefined)).toBe("normal");
    expect(readLevel("large")).toBe("large");
    expect(PEAK.subtle).toBeLessThan(PEAK.normal);
  });
});

it("keeps names clear of the icon they belong to", () => {
  expect(tipLift(1, 9)).toBe(23);
  // A large swell reaches 28.7 above the bar.
  expect(tipLift(PEAK.large, 9)).toBeCloseTo(40.7);
});
