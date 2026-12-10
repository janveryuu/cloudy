import { describe, expect, it } from "vitest";
import { shortElapsed, stepLabel } from "./LiveActivity";

describe("agent live activity", () => {
  it("names the step in plain words", () => {
    expect(stepLabel("Edit")).toBe("Editing");
    expect(stepLabel("Bash")).toBe("Running a command");
    expect(stepLabel("Grep")).toBe("Searching");
    expect(stepLabel("WebFetch")).toBe("Browsing");
    expect(stepLabel(null)).toBe("Thinking");
  });

  it("shows elapsed time briefly", () => {
    expect(shortElapsed(42_000)).toBe("42s");
    expect(shortElapsed(4 * 60_000 + 5_000)).toBe("4m");
    expect(shortElapsed(65 * 60_000)).toBe("1h 05m");
  });
});
