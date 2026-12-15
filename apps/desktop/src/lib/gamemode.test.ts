import { describe, expect, it } from "vitest";
import { fpsColor, sessionClock } from "./gamemode";

describe("game mode", () => {
  it("counts the session like a stopwatch", () => {
    expect(sessionClock(0, 65_000)).toBe("1:05");
    expect(sessionClock(0, 3_725_000)).toBe("1:02:05");
    expect(sessionClock(10_000, 0)).toBe("0:00");
  });
  it("colours the frame rate", () => {
    expect(fpsColor(144)).toBe("#34c47c");
    expect(fpsColor(45)).toBe("#f5a524");
    expect(fpsColor(20)).toBe("#ff5a5f");
    expect(fpsColor(null)).toBe("var(--island-muted)");
  });
});
