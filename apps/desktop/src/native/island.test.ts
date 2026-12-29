import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { fakeHost } from "./testing/fakeHost";

/** The resting island as the core runs it: what it says, how it moves, when the page takes over. */

const song = { available: true, title: "Golden Hour", artist: "JVKE", album: "", app: "Spotify", playing: true, shuffle: null, repeat: null, positionMs: 0, durationMs: 200_000, sampledAt: 0, artwork: null };
const core = fakeHost(
  {
    settings_get: { "pet.main": "cloudy", "island.pet": "1", "island.color": "onyx", "island.material": "satin", "island.lyrics": "1", "weather.units": "auto", "perf.mode": "smooth" },
    agents_snapshot: { sessions: [], focus: [], usage: [] },
    machine: { battery: false, cores: 8, memory: 16, reducedMotion: false, dark: true, clock: "h:mm tt", locale: "en-PH", usZone: false },
    island_mode: "notch",
  },
  {
    island_sense_now: [{ mic: [], camera: [] }, { hasBattery: true, plugged: true, percent: 80 }],
    media_state: { ...song, available: false, title: "", playing: false },
    permission_list: [],
    weather_get: { status: "ok", place: null, forecast: { place: null, fetchedAt: 0, utcOffset: 0, current: { temp: 28.4, feels: 0, humidity: 0, code: 2, isDay: true, wind: 0, precip: 0 }, hours: [], days: [], aqi: null } },
    lyrics_get: { status: "found", lyrics: { synced: [{ at: 1000, text: "It was just two lovers" }, { at: 4000, text: "Sittin' in the car" }], plain: null, instrumental: false } },
    shelf_open: null,
    sensors_watch: null,
  },
);
const { calls, names, send, run } = core;
const said = () => core.text(2, 2);
const shape = () => (core.last("island_shape") as unknown as { x: number; y: number; width: number; height: number }[])[0]!;
const point = (x: number, y: number, inside = true) => send("rest:overlay://cursor", { x, y, inside });
const agent = (status: string, project: string | null = "Cloudy") => ({ agent: "claude", status, effort: "high", sessionId: "s", project, workingCount: status === "writing" ? 1 : 0 });
const snapshot = (...focus: unknown[]) => send("agent://snapshot", { sessions: [{ agent: "claude", id: "s", lastTool: "Edit" }], focus, usage: [] });

beforeAll(async () => {
  await import("./main");
  send("rest:window://state", { scale: 1.5, visible: true });
  await run(600);
}, 20_000);
afterAll(core.end);
beforeEach(() => void (calls.length = 0));

it("rests as a calm pill in the notch: the time and the weather", async () => {
  await run(300);
  expect(said()).toEqual(["9:18", "28°"]);
  send("window://state", { scale: 1.5, visible: false });
  const before = core.presents;
  await run(4000);
  // Its ring breathes four times a second, and nothing more.
  expect(core.presents - before).toBeGreaterThan(12);
  expect(core.presents - before).toBeLessThan(22);
});

it("grows for an agent at work, a question and the end", async () => {
  snapshot(agent("writing"));
  await run(900);
  expect(said()).toEqual(expect.arrayContaining(["Cloudy", "Editing", "0s"]));
  expect(shape()).toMatchObject({ width: 254, height: 38, y: 0 });
  snapshot(agent("needs-you"));
  await run(900);
  expect(said()).toEqual(["Claude needs you"]);
  snapshot(agent("done"));
  await run(900);
  expect(said()[0]).toMatch(/^Cloudy is done/);
  snapshot();
  await run(900);
  expect(shape().width).toBe(200);
});

it("sings along, then rests between the lines", async () => {
  send("media://state", { ...song, sampledAt: Date.now() });
  await run(900);
  // Lines were found: the wide pill, nothing sung yet.
  expect(shape().width).toBe(434);
  await run(1500);
  expect(said()).toEqual(["It was just two lovers"]);
  await run(3000);
  expect(said()).toEqual(["Sittin' in the car"]);
  send("media://state", { ...song, available: false, title: "", playing: false });
  await run(900);
  expect(said()).toContain("9:18");
});

it("shows a popup, holds it while pointed at, and its buttons work", async () => {
  send("island://download", { name: "photo.png", path: "C:/d/photo.png" });
  await run(1200);
  expect(said().slice(0, 2)).toEqual(["photo.png", "Downloaded · drag it, or keep it on the shelf"]);
  point(340, 20);
  await run(9000);
  expect(said()).toContain("photo.png");
  expect(names()).not.toContain("panel_open");
  // "Open" is the first button, right of the text.
  const x = 340 - 194 + 388 - 14 - 28 * 2 - 8 - 20;
  point(x, 33);
  expect(core.last("cursor_hand")).toEqual({ on: true });
  send("rest:pointer://down", { x, y: 33, inX: x, inY: 33 });
  send("rest:pointer://up", { x, y: 33, inX: x, inY: 33 });
  await run(900);
  expect(calls.find(([n, a]) => n === "ask" && a.name === "shelf_open")?.[1].args).toEqual({ path: "C:/d/photo.png" });
  expect(said()).toContain("9:18");
  // The file itself can be pulled out.
  send("island://download", { name: "b.zip", path: "C:/d/b.zip" });
  await run(1200);
  send("rest:pointer://down", { x: 180, y: 33, inX: 180, inY: 33 });
  send("rest:pointer://move", { x: 190, y: 40, inX: 190, inY: 40 });
  expect(core.last("drag_out")).toEqual({ paths: ["C:/d/b.zip"] });
  send("rest:pointer://wheel", 120);
  await run(900);
  expect(said()).toContain("9:18");
  point(0, 300, false);
});

it("opens in step with its page, steps aside, and comes back", async () => {
  point(340, 10);
  await run(60);
  expect(names()).toContain("panel_warm");
  expect(names()).not.toContain("panel_open");
  await run(100);
  expect(core.last("panel_open")).toMatchObject({ page: "clock", shelf: [], dropping: false, asking: [] });
  await run(60);
  expect(shape().height).toBeGreaterThan(50);
  // The shape is done, the page isn't: a placeholder waits.
  await run(1500);
  expect(shape()).toMatchObject({ width: 504, height: 184 });
  expect(names()).not.toContain("panel_swap");
  send("panel://ready");
  await run(50);
  expect(names().filter((n) => n === "panel_swap")).toHaveLength(1);
  send("rest:window://state", { scale: 1.5, visible: false });
  // The page answers for itself now.
  calls.length = 0;
  send("island://open", { page: "notes" });
  expect(names()).not.toContain("panel_open");
  send("panel://closed", { page: "notes", hidden: false, floating: false, inside: false });
  send("rest:window://state", { scale: 1.5, visible: true });
  await run(20);
  expect(shape()).toMatchObject({ width: 200, height: 38 });
  expect(said()).toContain("9:18");
  point(340, 10);
  await run(200);
  expect(core.last("panel_open")).toMatchObject({ page: "notes" });
  // Leaving early folds it up again.
  point(340, 400, false);
  await run(1200);
  expect(names()).toContain("panel_cancel");
  expect(shape().width).toBe(200);
});

it("stays open for a permission prompt, and gives up on a page that never comes", async () => {
  send("permission://changed", [{ id: "p1" }]);
  await run(100);
  expect(core.last("panel_open")).toMatchObject({ asking: [{ id: "p1" }] });
  point(340, 400, false);
  await run(1500);
  expect(names()).not.toContain("panel_cancel");
  send("permission://changed", []);
  await run(9000);
  expect(names()).toContain("panel_cancel");
  await run(900);
  expect(shape().width).toBe(200);
});

it("stretches, breaks free, floats and hides", async () => {
  send("rest:pointer://down", { x: 340, y: 10, inX: 340, inY: 10 });
  send("rest:pointer://move", { x: 340, y: 30, inX: 340, inY: 30 });
  expect(core.last("island_drag")).toEqual({ mode: "notch" });
  send("island://drag", { stretch: 30, lean: 0, floating: false, home: false });
  await run(500);
  expect(shape()).toMatchObject({ width: 188, height: 68 });
  send("island://drag", { stretch: 0, lean: 0, floating: true, home: false });
  await run(900);
  expect(shape().y).toBe(8);
  send("island://drag-end", "floating");
  await run(900);
  expect(shape().y).toBe(8);
  send("panel://closed", { page: "settings", hidden: true, floating: false, inside: false });
  await run(100);
  expect(shape()).toMatchObject({ width: 84, height: 19 });
  expect(said()).toEqual([]);
  send("rest:pointer://down", { x: 340, y: 4, inX: 340, inY: 4 });
  send("rest:pointer://up", { x: 340, y: 4, inX: 340, inY: 4 });
  await run(900);
  expect(shape().width).toBe(200);
});

it("keeps quiet in a game, but for what matters", async () => {
  send("gamemode://state", { active: true, manual: false, app: "Game", pid: 1, since: 0, fps: 144 });
  await run(900);
  expect(said()).toEqual(expect.arrayContaining(["144"]));
  expect(shape().width).toBe(384);
  send("island://wifi", { ssid: "Home", signal: 4 });
  point(340, 10);
  await run(500);
  expect(names()).not.toContain("panel_open");
  send("island://hud", { kind: "volume", value: 0.4, muted: false });
  await run(700);
  expect(said()).toEqual(["40"]);
  send("gamemode://state", { active: false, manual: false, app: "", pid: 0, since: 0, fps: null });
  point(340, 400, false);
  await run(9000);
  expect(shape().width).toBe(200);
});

it("draws every kind of popup, in every material, without a hiccup", async () => {
  const headphones = { id: "h", name: "Buds", kind: "headphones", battery: 25 };
  const news: [string, unknown][] = [
    ["island://screenshot", { name: "s.png", path: "C:/s.png" }],
    ["island://toast", { app: "Discord", title: "Mia", body: "hey" }],
    ["island://toast", { app: "Discord", title: "Mia", body: "you there?" }],
    ["island://device", { device: headphones, connected: true }],
    ["island://device", { device: headphones, connected: false }],
    ["island://power", { hasBattery: true, plugged: false, percent: 80 }],
    ["island://power", { hasBattery: true, plugged: false, percent: 19 }],
    ["island://privacy", { mic: ["Zoom"], camera: ["Zoom"] }],
    ["island://hud", { kind: "brightness", value: 0.7 }],
    ["focus://state", { phase: "work", running: true, endsAt: Date.now() + 1000 }],
    ["focus://state", { phase: "short-break", running: false, endsAt: null, remainingMs: 0 }],
    ["media://state", { ...song, artwork: "data:a" }],
    ["media://state", { ...song, title: "Next", artwork: "data:b" }],
  ];
  for (const material of ["glass", "matte", "satin"]) {
    send("settings://changed", { key: "island.material", value: material });
    for (const [event, payload] of news) {
      send(event, payload);
      await run(150);
    }
    await run(20_000);
  }
  expect(names()).toContain("glass");
  send("machine://changed", { reducedMotion: true });
  send("island://hud", { kind: "volume", value: 0, muted: true });
  await run(20);
  expect(said()).toEqual(["Muted"]);
});
