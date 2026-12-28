import { afterAll, beforeAll, expect, it } from "vitest";
import type { Host } from "./canvas";

/** Runs everything the core runs, in a place without a browser (this test has none either). */

const real = { setTimeout, setInterval, clearTimeout, clearInterval };
const g = globalThis as unknown as { __host: Host; __event: (e: string, json: string) => void; __frame: () => number };
let now = 0;
let presents = 0;
let calls: [string, Record<string, unknown>][] = [];
const settings: Record<string, string> = { "pet.main": "cloudy", "sounds.enabled": "1", "perf.mode": "smooth" };

const send = (event: string, payload: unknown = null) => g.__event(event, JSON.stringify(payload));
const names = () => calls.map(([n]) => n);
const run = (ms: number) => {
  const end = now + ms;
  while (now < end) {
    const wait = g.__frame();
    if (wait < 0) break;
    now += Math.max(1, wait);
  }
  now = Math.max(now, end);
};
let body = { x: 0, y: 0, width: 0, height: 0 };

beforeAll(async () => {
  g.__host = {
    now: () => now,
    string: () => undefined,
    forget: () => undefined,
    image: () => [1, 64, 64],
    pixels: () => 1,
    layer: () => undefined,
    present: () => void presents++,
    measure: () => 10,
    invoke: (name, args) => {
      const a = JSON.parse(args) as Record<string, unknown>;
      calls.push([name, a]);
      if (name === "set_hitboxes") body = (a as unknown as (typeof body)[])[0]!;
      if (name === "settings_get") return JSON.stringify(settings);
      if (name === "shop_state") return '{"equipped":[]}';
      if (name === "agents_snapshot") return '{"sessions":[],"focus":[],"usage":[]}';
      if (name === "machine") return '{"battery":false,"cores":8,"memory":16,"reducedMotion":false}';
      return "";
    },
    log: (m) => {
      throw new Error(m);
    },
  };
  await import("./main");
  send("window://state", { scale: 1.5, visible: true });
}, 20_000);
afterAll(() => void Object.assign(globalThis, real));

it("draws, then sleeps while hidden", () => {
  run(500);
  expect(presents).toBeGreaterThan(3);
  send("window://state", { scale: 1.5, visible: false });
  const before = presents;
  run(500);
  expect(presents).toBe(before);
  send("window://state", { scale: 1.5, visible: true });
  run(100);
  expect(presents).toBeGreaterThan(before);
});

it("opens the cards when the cursor rests on it and closes them after", () => {
  calls = [];
  const over = { x: body.x + body.width / 2, y: body.y + body.height / 2, inside: true };
  send("overlay://cursor", over);
  run(2000);
  expect(calls).toContainEqual(["pet_cards", { cards: true, reminder: null }]);
  send("overlay://cursor", { x: 0, y: 0, inside: false });
  run(2000);
  expect(calls.at(-1)).toEqual(["pet_cards", { cards: false, reminder: null }]);
});

it("tells a click, a drag and a right click apart", () => {
  calls = [];
  send("pointer://down", { x: 10, y: 10 });
  send("pointer://up");
  expect(names()).toEqual(["sound"]);
  send("pointer://down", { x: 10, y: 10 });
  send("pointer://move", { x: 40, y: 10 });
  send("pet://drag", { vx: 300, vy: 0 });
  run(200);
  send("pointer://up");
  send("pet://drag-end", { x: 1, y: 1 });
  send("pointer://menu");
  run(200);
  expect(names()).toContain("pet_drag_start");
  expect(names()).toContain("menu_open");
});

it("shows a reminder and acts out the answer", () => {
  calls = [];
  send("reminder://due", "water");
  run(200);
  expect(calls).toContainEqual(["pet_cards", { cards: false, reminder: "water" }]);
  send("petcards://answer", { kind: "water", action: "done" });
  run(3000);
  expect(calls).toContainEqual(["pet_cards", { cards: false, reminder: null }]);
  expect(calls).toContainEqual(["sound", { name: "gulp" }]);
});

it("follows agents, keys, new looks and items without a hiccup", () => {
  const f = (agent: string, status: string) => ({ agent, status, effort: "high", sessionId: null, project: null, workingCount: 1 });
  for (const status of ["thinking", "writing", "running", "needs-you", "error", "done", "idle"]) {
    send("agent://snapshot", { sessions: [], focus: [f("claude", status), f("codex", "writing"), f("antigravity", "thinking")], usage: [] });
    send("input://activity", { keys: 3, scroll: 1 });
    run(700);
  }
  for (const kind of ["puff", "nova", "mochi", "cloudy"]) {
    send("settings://changed", { key: "pet.main", value: kind });
    run(300);
  }
  send("shop://state", { equipped: ["aura_ember", "kitten", "beanie"] });
  send("machine://changed", { battery: true, cores: 2, memory: 4, reducedMotion: true });
  send("game://levelup");
  send("reminder://expired", "water");
  run(1000);
});
