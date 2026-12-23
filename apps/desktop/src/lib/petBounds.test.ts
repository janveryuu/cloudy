import { describe, expect, it } from "vitest";
import { LOOKS, bodyFrame } from "@cloudy/pet-rig";
import { dragLimits } from "./petBounds";

describe("dragLimits", () => {
  for (const look of LOOKS) {
    for (const size of [220, 440]) {
      it(`${look} at ${size}px reaches every edge with its body`, () => {
        const box = { w: size, h: (size * 46) / 52 };
        const stage = { w: 900, h: 420 };
        const l = dragLimits(look, box, stage);
        const f = bodyFrame(look);
        expect(l.minY + f.y0 * box.h).toBeCloseTo(0);
        expect(l.maxY + f.y1 * box.h).toBeCloseTo(stage.h);
        expect(l.minX + f.x0 * box.w).toBeCloseTo(0);
        expect(l.maxX + f.x1 * box.w).toBeCloseTo(stage.w);
        expect(l.minY).toBeLessThan(0);
      });
    }
  }
});
