import { describe, expect, it } from "vitest";
import { lineAt } from "./lyrics";

describe("lyrics timing", () => {
  const lines = [
    { at: 1000, text: "a" },
    { at: 4000, text: "b" },
    { at: 9000, text: "c" },
  ];
  it("finds the line being sung, a touch early", () => {
    expect(lineAt(lines, 0)).toBe(-1);
    expect(lineAt(lines, 900)).toBe(0); // within the lead
    expect(lineAt(lines, 3000)).toBe(0);
    expect(lineAt(lines, 4000)).toBe(1);
    expect(lineAt(lines, 60_000)).toBe(2);
    expect(lineAt([], 5000)).toBe(-1);
  });
});
