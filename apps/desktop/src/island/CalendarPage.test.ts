import { describe, expect, it } from "vitest";
import { monthGrid } from "./CalendarPage";

describe("monthGrid", () => {
  it("pads December 2026 to whole weeks, Monday first", () => {
    const g = monthGrid(2026, 11, 1);
    expect(g.length % 7).toBe(0);
    expect(g.slice(0, 2)).toEqual([null, 1]); // 1 Dec 2026 is a Tuesday
    expect(g.filter((d) => d !== null)).toHaveLength(31);
  });
  it("handles a leap February, Sunday first", () => {
    const g = monthGrid(2028, 1, 0);
    expect(g.filter((d) => d !== null)).toHaveLength(29);
    expect(g[2]).toBe(1); // 1 Feb 2028 is a Tuesday
  });
});
