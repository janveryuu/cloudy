import { describe, expect, it } from "vitest";
import { boxToPhys, logicalSize, toLogical, toPhys, type Side } from "./orient";

// A 170 × 1080 side dock window: logical frame 1080 wide, 170 tall.
const LH = 170;

describe("dock orientation", () => {
  it("swaps the frame size on the sides", () => {
    expect(logicalSize("bottom", 1920, 170)).toEqual([1920, 170]);
    expect(logicalSize("left", 170, 1080)).toEqual([1080, 170]);
  });

  it("puts the logical bottom on the screen edge and the start at the top", () => {
    // Logical bottom-left corner (start of the bar, at the edge).
    expect(toPhys("left", LH, 0, LH)).toEqual([0, 0]);
    expect(toPhys("right", LH, 0, LH)).toEqual([170, 0]);
    // Logical top-right: far end, away from the edge.
    expect(toPhys("left", LH, 1080, 0)).toEqual([170, 1080]);
    expect(toPhys("right", LH, 1080, 0)).toEqual([0, 1080]);
  });

  it("round-trips points on every side", () => {
    for (const side of ["bottom", "left", "right"] as Side[]) {
      const [x, y] = toPhys(side, LH, 321, 47);
      expect(toLogical(side, LH, x, y)).toEqual([321, 47]);
    }
  });

  it("maps boxes to normalised physical boxes", () => {
    expect(boxToPhys("left", LH, { x0: 100, y0: 114, x1: 600, y1: 162 })).toEqual({ x0: 8, y0: 100, x1: 56, y1: 600 });
    expect(boxToPhys("right", LH, { x0: 100, y0: 114, x1: 600, y1: 162 })).toEqual({ x0: 114, y0: 100, x1: 162, y1: 600 });
  });
});
