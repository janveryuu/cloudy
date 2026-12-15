import { describe, expect, it } from "vitest";
import { PEEK_IDLE, peekStep } from "./dragPeek";

const run = (samples: [number, number, boolean, boolean, number][], blocked = false) => {
  let s = PEEK_IDLE;
  const actions: string[] = [];
  for (const [x, y, inside, down, t] of samples) {
    const [n, a] = peekStep(s, { x, y, inside, down }, t, 340, blocked);
    s = n;
    if (a) actions.push(a);
  }
  return actions;
};

describe("drag toward the island", () => {
  it("opens when a held drag from below reaches the top centre, ends on release", () => {
    expect(run([[340, 420, false, true, 0], [345, 300, false, true, 100], [345, 120, false, true, 260], [345, 100, false, true, 300], [345, 100, false, false, 400]])).toEqual(["open", "end"]);
  });
  it("ignores plain moves, quick flicks, the sides and drags of the island itself", () => {
    expect(run([[340, 420, false, false, 0], [345, 100, false, false, 300]])).toEqual([]);
    expect(run([[340, 420, false, true, 0], [345, 100, false, true, 90]])).toEqual([]);
    expect(run([[40, 420, false, true, 0], [20, 100, false, true, 300]])).toEqual([]);
    expect(run([[340, 20, true, true, 0], [345, 100, true, true, 300]])).toEqual([]);
  });
  it("stays quiet during a game", () => {
    expect(run([[340, 420, false, true, 0], [345, 100, false, true, 300]], true)).toEqual([]);
  });
});
