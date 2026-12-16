import { describe, expect, it } from "vitest";
import { notchBottom, shoulderRadius } from "./notch";
import { restingTime } from "./LiveActivity";

describe("notch shape", () => {
  it("keeps the resting notch a cut-out, not a pill", () => {
    // A pill would round by half its height (17 px at 34 px tall).
    expect(notchBottom(34, false, false)).toBeLessThan(17);
    expect(notchBottom(34, false, false)).toBeGreaterThanOrEqual(12);
    expect(notchBottom(120, false, false)).toBe(16);
  });

  it("rounds the open panel deeper and the hidden bump barely", () => {
    expect(notchBottom(300, true, false)).toBe(30);
    expect(notchBottom(7, false, true)).toBe(5);
  });

  it("keeps the shoulders small and in proportion", () => {
    expect(shoulderRadius(34, false, false)).toBe(10);
    expect(shoulderRadius(20, false, false)).toBe(8);
    expect(shoulderRadius(60, false, false)).toBe(12);
    expect(shoulderRadius(300, true, false)).toBe(16);
    expect(shoulderRadius(7, false, true)).toBe(4);
  });
});

describe("resting time", () => {
  const d = new Date(2026, 11, 16, 21, 18);
  it("drops AM/PM and the weekday on 12-hour clocks", () => {
    expect(restingTime(d, "en-US")).toBe("9:18");
  });
  it("keeps 24-hour clocks as they are", () => {
    expect(restingTime(d, "en-GB")).toBe("21:18");
  });
});
