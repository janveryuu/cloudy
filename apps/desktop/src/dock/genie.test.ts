import { describe, expect, it } from "vitest";
import { fromDockFrame, genieVertex, toDockFrame } from "./genie";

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

describe("genie on a side dock", () => {
  const sideIcon = [8, 300, 40, 40] as const; // left dock icon

  it("starts on the window and ends on the icon after turning back", () => {
    for (const side of [1, 2]) {
      const icon = side === 1 ? sideIcon : ([1872, 300, 40, 40] as const);
      const f = toDockFrame(side, win);
      const t = toDockFrame(side, icon);
      const corners = (p: number) =>
        [fromDockFrame(side, genieVertex(0, 0, f, t, p)), fromDockFrame(side, genieVertex(1, 1, f, t, p))].flat().sort((a, b) => a - b);
      expect(corners(0)).toEqual([win[0], win[1], win[0] + win[2], win[1] + win[3]].sort((a, b) => a - b));
      expect(corners(1)).toEqual([icon[0], icon[1], icon[0] + icon[2], icon[1] + icon[3]].sort((a, b) => a - b));
    }
  });

  it("pours toward a left dock: the edge nearest the dock leads", () => {
    const f = toDockFrame(1, win);
    const t = toDockFrame(1, sideIcon);
    // v = 1 is the window's left edge in the turned frame.
    const near = fromDockFrame(1, genieVertex(0.5, 1, f, t, 0.5))[0];
    const far = fromDockFrame(1, genieVertex(0.5, 0, f, t, 0.5))[0];
    expect(win[0] - near).toBeGreaterThan(win[0] + win[2] - far);
  });
});
