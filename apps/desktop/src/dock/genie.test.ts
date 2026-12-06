import { describe, expect, it } from "vitest";
import { genieVertex } from "./genie";

const win = [200, 100, 800, 600] as const; // x, y, w, h
const icon = [900, 1030, 40, 40] as const;

describe("genie geometry", () => {
  it("starts exactly on the window", () => {
    expect(genieVertex(0, 0, win, icon, 0)).toEqual([200, 100]);
    expect(genieVertex(1, 1, win, icon, 0)).toEqual([1000, 700]);
  });

  it("ends exactly on the icon", () => {
    const [x0, y0] = genieVertex(0, 0, win, icon, 1);
    const [x1, y1] = genieVertex(1, 1, win, icon, 1);
    expect([x0, y0]).toEqual([900, 1030]);
    expect([x1, y1]).toEqual([940, 1070]);
  });

  it("pours bottom-first: lower rows lead halfway through", () => {
    const top = genieVertex(0.5, 0, win, icon, 0.5)[1];
    const bottom = genieVertex(0.5, 1, win, icon, 0.5)[1];
    expect(bottom - 700).toBeGreaterThan(top - 100);
  });

  it("forms a funnel: rows nearer the icon are narrower mid-way", () => {
    const width = (v: number) => genieVertex(1, v, win, icon, 0.35)[0] - genieVertex(0, v, win, icon, 0.35)[0];
    expect(width(1)).toBeLessThan(width(0));
  });
});
