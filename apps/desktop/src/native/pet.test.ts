import { afterAll, beforeAll, expect, it } from "vitest";
import { fakeHost } from "./testing/fakeHost";

/** Runs everything the core runs, in a place without a browser (this test has none either). */

const core = fakeHost({
  settings_get: { "pet.main": "cloudy", "sounds.enabled": "1", "perf.mode": "smooth" },
  shop_state: { equipped: [] },
  agents_snapshot: { sessions: [], focus: [], usage: [] },
  machine: { battery: false, cores: 8, memory: 16, reducedMotion: false },
});
const { calls, names, send, run } = core;
type Box = { x: number; y: number; width: number; height: number };

beforeAll(async () => {
  await import("./main");
  send("window://state", { scale: 1.5, visible: true });
}, 20_000);
afterAll(core.end);

it("draws, then sleeps while hidden", async () => {
  await run(500);
  expect(core.presents).toBeGreaterThan(3);
  send("window://state", { scale: 1.5, visible: false });
  const before = core.presents;
  await run(500);
  expect(core.presents).toBe(before);
  send("window://state", { scale: 1.5, visible: true });
  await run(100);
  expect(core.presents).toBeGreaterThan(before);
});

it("opens the cards when the cursor rests on it and closes them after", async () => {
  const body = (core.last("set_hitboxes") as unknown as Box[])[0]!;
  calls.length = 0;
  const over = { x: body.x + body.width / 2, y: body.y + body.height / 2, inside: true };
  send("overlay://cursor", over);
  await run(2000);
  expect(calls).toContainEqual(["pet_cards", { cards: true, reminder: null }]);
  send("overlay://cursor", { x: 0, y: 0, inside: false });
  await run(2000);
  expect(calls.at(-1)).toEqual(["pet_cards", { cards: false, reminder: null }]);
});

it("tells a click, a drag and a right click apart", async () => {
  calls.length = 0;
  send("pointer://down", { x: 10, y: 10 });
  send("pointer://up");
  expect(names()).toEqual(["sound"]);
  send("pointer://down", { x: 10, y: 10 });
  send("pointer://move", { x: 40, y: 10 });
  send("pet://drag", { vx: 300, vy: 0 });
  await run(200);
  send("pointer://up");
  send("pet://drag-end", { x: 1, y: 1 });
  send("pointer://menu");
  await run(200);
  expect(names()).toContain("pet_drag_start");
  expect(names()).toContain("menu_open");
});

it("shows a reminder and acts out the answer", async () => {
  calls.length = 0;
  send("reminder://due", "water");
  await run(200);
  expect(calls).toContainEqual(["pet_cards", { cards: false, reminder: "water" }]);
  send("petcards://answer", { kind: "water", action: "done" });
  await run(3000);
  expect(calls).toContainEqual(["pet_cards", { cards: false, reminder: null }]);
  expect(calls).toContainEqual(["sound", { name: "gulp" }]);
});

it("follows agents, keys, new looks and items without a hiccup", async () => {
  const f = (agent: string, status: string) => ({ agent, status, effort: "high", sessionId: null, project: null, workingCount: 1 });
  for (const status of ["thinking", "writing", "running", "needs-you", "error", "done", "idle"]) {
    send("agent://snapshot", { sessions: [], focus: [f("claude", status), f("codex", "writing"), f("antigravity", "thinking")], usage: [] });
    send("input://activity", { keys: 3, scroll: 1 });
    await run(700);
  }
  for (const kind of ["puff", "nova", "mochi", "cloudy"]) {
    send("settings://changed", { key: "pet.main", value: kind });
    await run(300);
  }
  send("shop://state", { equipped: ["aura_ember", "kitten", "beanie"] });
  send("machine://changed", { battery: true, cores: 2, memory: 4, reducedMotion: true });
  send("game://levelup");
  send("reminder://expired", "water");
  await run(1000);
});
