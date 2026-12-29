import { describe, expect, it } from "vitest";
import type { AgentSnapshot, PetFocus } from "./agents";
import { rosterOf } from "./petRoster";

const f = (agent: PetFocus["agent"], status: PetFocus["status"], workingCount = 0): PetFocus => ({ agent, status, effort: "medium", sessionId: null, project: null, workingCount });

const snap = (focus: PetFocus[]): AgentSnapshot => ({ sessions: [], focus, usage: [] });

describe("rosterOf", () => {
  it("rests alone without agents", () => {
    const r = rosterOf(snap([]), "cloudy");
    expect(r.focus.status).toBe("idle");
    expect(r.companions).toEqual([]);
  });
  it("brings out other busy agents only", () => {
    const r = rosterOf(snap([f("claude", "thinking", 1), f("codex", "idle"), f("antigravity", "writing", 1)]), "cloudy");
    expect(r.focus.agent).toBe("claude");
    expect(r.companions.map((c) => [c.kind, c.focus.agent])).toEqual([["nova", "antigravity"]]);
  });
  it("lets Mochi follow whoever needs you, without company", () => {
    const r = rosterOf(snap([f("claude", "writing", 2), f("codex", "needs-you")]), "mochi");
    expect(r.focus.agent).toBe("codex");
    expect(r.companions).toEqual([]);
  });
});
