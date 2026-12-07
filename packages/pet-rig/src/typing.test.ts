import { describe, expect, it } from "vitest";
import { KEY_SLOTS, PetEngine } from "./engine";
import { EFFORT_LEVELS, type AgentStatus, type Effort } from "./types";

const FRAME = 1 / 60;

function run(e: PetEngine, seconds: number) {
  let pose = e.tick(0);
  for (let t = 0; t < seconds; t += FRAME) pose = e.tick(FRAME);
  return pose;
}

describe("typing", () => {
  it("a key press shows on the very next frame", () => {
    const e = new PetEngine();
    run(e, 0.5);
    e.key();
    expect(e.takeUrgent()).toBe(true);
    expect(e.takeUrgent()).toBe(false);
    const pose = e.tick(FRAME);
    expect(pose.action).toBe("type");
    expect(pose.typing).toBe(true);
    // One paw is down on the keys; the other still hovers.
    expect(Math.max(...pose.press)).toBeGreaterThan(0.7);
    expect(Math.min(...pose.arms)).toBeLessThan(Math.max(...pose.arms));
    expect(pose.keys.some((k) => k > 0.8)).toBe(true);
  });

  it("paws alternate, each on its own half of the keyboard", () => {
    const e = new PetEngine();
    run(e, 0.2);
    for (let i = 0; i < 40; i++) {
      e.key();
      const pose = e.tick(0.12);
      const paw = pose.press[0] > pose.press[1] ? 0 : 1;
      const lit = pose.keys.indexOf(Math.max(...pose.keys));
      if (lit < KEY_SLOTS) expect(Math.floor(lit / (KEY_SLOTS / 2))).toBe(paw);
      expect(paw).toBe(i % 2);
    }
  });

  it("a struck key springs back within a fifth of a second", () => {
    const e = new PetEngine();
    e.key();
    const pose = run(e, 0.2);
    expect(Math.max(...pose.press)).toBeLessThan(0.05);
  });

  it("eyes look down at the keys while typing", () => {
    const e = new PetEngine();
    e.look(0, -1);
    e.key();
    const pose = run(e, 0.3);
    expect(pose.lookY).toBeGreaterThan(0.5);
  });
});

describe("agent at work", () => {
  const strikesIn = (status: AgentStatus, effort: Effort, seconds = 4) => {
    const e = new PetEngine();
    e.setAgent(status, effort);
    const start = run(e, 0.1).strikes;
    return run(e, seconds).strikes - start;
  };

  it("types faster at higher effort", () => {
    const counts = EFFORT_LEVELS.map((lvl) => strikesIn("writing", lvl));
    for (let i = 1; i < counts.length; i++) expect(counts[i]!).toBeGreaterThan(counts[i - 1]!);
    expect(counts[0]!).toBeGreaterThan(5);
  });

  it("types a command, then stops to watch it run", () => {
    const e = new PetEngine();
    e.setAgent("running", "high");
    const early = run(e, 1).strikes;
    expect(early).toBeGreaterThan(3);
    const later = run(e, 3).strikes;
    expect(later - early).toBeLessThanOrEqual(2);
    expect(e.tick(FRAME).lookY).toBeLessThan(-0.4); // watching the screen
  });

  it("does not type while thinking or reading", () => {
    expect(strikesIn("thinking", "max")).toBe(0);
    expect(strikesIn("reading", "max")).toBe(0);
  });

  it("looks up while thinking and down while reading", () => {
    const think = new PetEngine();
    think.setAgent("thinking", "medium");
    expect(run(think, 1).lookY).toBeLessThan(-0.5);
    const read = new PetEngine();
    read.setAgent("reading", "medium");
    expect(run(read, 1).lookY).toBeGreaterThan(0.3);
  });

  it("raises a paw to the chin while thinking", () => {
    const e = new PetEngine();
    e.setAgent("thinking", "medium");
    const pose = run(e, 1);
    expect(pose.arms[1]).toBeGreaterThan(0.4);
    expect(pose.arms[0]).toBeLessThan(0.2);
  });

  it("new statuses count as work", () => {
    for (const s of ["delegating", "compacting"] as const) {
      const e = new PetEngine();
      e.setAgent(s, "medium");
      expect(run(e, 0.5).action).toBe("agent-work");
    }
  });
});
