import { describe, expect, it } from "vitest";
import { rank, score } from "./search";

const apps = ["Visual Studio Code", "Microsoft Edge", "Spotify", "Steam", "Settings", "Snipping Tool", "Café Notes"].map((name) => ({ name }));

describe("launcher search", () => {
  it("prefers whole-name prefix over word prefix and substring", () => {
    expect(rank(apps, "s").map((a) => a.name).slice(0, 3)).toEqual(["Steam", "Spotify", "Settings"]);
  });

  it("matches word starts and acronyms", () => {
    expect(rank(apps, "code")[0]?.name).toBe("Visual Studio Code");
    expect(rank(apps, "vsc")[0]?.name).toBe("Visual Studio Code");
    expect(rank(apps, "edge")[0]?.name).toBe("Microsoft Edge");
  });

  it("finds tight subsequences, not scattered letters, and ignores accents and case", () => {
    expect(score("Notepad", "ntpd")).toBeGreaterThan(0);
    expect(score("Epson Software Updater", "note")).toBe(0);
    expect(rank(apps, "CAFE")[0]?.name).toBe("Café Notes");
  });

  it("returns nothing for an empty or unmatched query", () => {
    expect(rank(apps, "   ")).toEqual([]);
    expect(rank(apps, "zzzq")).toEqual([]);
  });
});
