import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { fakeHost } from "./testing/fakeHost";

/** The dock as the core runs it: what it shows, what its buttons do, when it hides. */

const app = (id: string, more: object = {}) => ({ id, name: id[0]!.toUpperCase() + id.slice(1), icon: `icon-${id}`, pinned: true, running: false, active: false, windows: [], ...more });
const apps = [app("files"), app("edge", { running: true, active: true, windows: [{ hwnd: 1, title: "a", minimized: false }, { hwnd: 2, title: "b", minimized: false }] }), app("mail"), app("notes", { pinned: false, running: true })];
const song = { available: true, title: "Golden Hour", artist: "JVKE", album: "", app: "Spotify", playing: false, shuffle: null, repeat: null, positionMs: 0, durationMs: 200_000, sampledAt: 0, artwork: null };
const core = fakeHost(
  {
    settings_get: { "pet.main": "cloudy", "dock.theme": "obsidian", "dock.layout": "bar", "dock.position": "bottom", "dock.magnify": "1", "dock.autohide": "0", "dock.startWidth": "48", "dock.maxApps": "0", "island.enabled": "1", "app.mode": "both", "weather.units": "auto", "perf.mode": "smooth", lang: "en" },
    agents_snapshot: { sessions: [], focus: [], usage: [] },
    machine: { battery: false, cores: 8, memory: 16, reducedMotion: false, dark: true, clock: "h:mm tt", locale: "en-PH", usZone: false },
    dock_apps: apps,
    dock_stats: { cpu: 7, ram: 41, gpu: 3, volume: 60, muted: false },
    today: { short: "12/28/2026", long: "" },
  },
  {
    dock_icon: "data:image/png;base64,x",
    media_state: { ...song, available: false, title: "" },
    weather_get: { status: "ok", place: null, forecast: { place: { name: "Manila" }, fetchedAt: 0, utcOffset: 0, current: { temp: 28.4, code: 2, isDay: true }, hours: [], days: [], aqi: null } },
    net_wifi: { available: true, on: true, connected: { signal: 80 }, wired: false },
    dock_menu_open: null, dock_warm: null, dock_app_click: null, dock_toggle_launcher: null, dock_pins_reorder: null, dock_volume: null, dock_show_desktop: null, settings_set: null, dock_player_detach: null, media_command: null,
  },
);
const { calls, names, send, run } = core;
const [W, H] = [1920, 176];
/** Middle of the bar. */
const MID = H - 32;
const APPS = 2, SEARCH = 3, MUSIC = 4, WEATHER = 5, STATS = 6, END = 7, TIP = 9;
const said = (slot: number) => core.text(3, slot);
const set = (key: string, value: string) => send("settings://changed", { key, value });
const asked = () => calls.filter(([n]) => n === "ask").map(([, a]) => a as { name: string; args: Record<string, unknown> });
const ask = (name: string) => asked().filter((a) => a.name === name).at(-1)?.args;
const hitbox = () => (core.last("dock_hitboxes") as { boxes: { x: number; y: number; width: number; height: number }[] } | undefined)?.boxes;
const mouse = (event: string, x: number, y = MID) => send(`dock-0:pointer://${event}`, { x, y, inX: x, inY: y });
const feed = (x: number, y = MID, inside = true) => send("dock-0:overlay://cursor", { x, y, inside, down: false });
async function click(x: number, y = MID) {
  mouse("hover", x, y);
  mouse("down", x, y);
  await run(30);
  mouse("up", x, y);
  await run(30);
}
let icons: Record<string, number> = {};
/** Middles of the app icons, as the core was told. */
const learn = () => {
  const r = core.last("dock_icon_rects") as { rects: [string, number[]][] } | undefined;
  if (r) icons = Object.fromEntries(r.rects.map(([id, [x = 0, , w = 0]]) => [id, x + w / 2]));
};

beforeAll(async () => {
  await import("./main");
  send("dock://window", { n: 0, scale: 1, visible: false, w: W, h: H });
  await run(50);
  expect(names()).toContain("dock_ready");
  send("dock://window", { n: 0, scale: 1, visible: true, w: W, h: H });
  await run(1200);
  learn();
}, 20_000);
afterAll(core.end);
beforeEach(() => void (calls.length = 0));

it("lays out apps, search, weather, load and the clock around the middle", () => {
  expect(said(SEARCH)).toEqual(["Search or open"]);
  expect(said(WEATHER)).toEqual(["28°"]);
  expect(said(STATS)).toEqual(["7%", "3%", "41%", "60%"]);
  expect(said(END)).toEqual(["9:18 AM", "12/28/2026"]);
  expect(Object.keys(icons)).toEqual(["files", "edge", "mail", "notes"]);
  expect(icons.edge! - icons.files!).toBe(40);
  // One gap between pinned and running ones.
  expect(icons.notes! - icons.mail!).toBe(44);
});

it("sleeps while nothing changes but the pet", async () => {
  const before = core.presents;
  await run(5000);
  // Its own pace is 20 pictures a second.
  expect(core.presents - before).toBeLessThan(5 * 22);
});

it("opens apps, the launcher and menus where they were pressed", async () => {
  await click(icons.edge!);
  expect(ask("dock_app_click")).toMatchObject({ n: 0, id: "edge", genie: true, icon: [icons.edge! - 16, H - 46, 32, 28] });
  mouse("menu", icons.files!);
  await run(20);
  expect(ask("dock_menu_open")).toMatchObject({ kind: "app", appId: "files", x: icons.files!, y: H - 56 });
  send("dock://menu", false);
  const { x, width } = (await rested())!;
  await click(x + 20);
  expect(ask("dock_toggle_launcher")).toMatchObject({ n: 0, y: H - 56 });
  await click(x + width - 40);
  expect(ask("dock_menu_open")).toMatchObject({ kind: "calendar" });
  send("dock://menu", false);
  await click(x + width - 10);
  expect(asked().map((a) => a.name)).toContain("dock_show_desktop");
  // Pressed here, let go elsewhere: nothing.
  calls.length = 0;
  mouse("down", icons.files!);
  mouse("move", icons.files! + 2);
  mouse("up", 5, 5);
  await run(20);
  expect(asked()).toEqual([]);
});

/** Where the bar takes the mouse when nothing is held. */
async function rested() {
  feed(300, 10, false);
  await run(900);
  set("dock.magnify", "0");
  await run(100);
  set("dock.magnify", "1");
  await run(100);
  return hitbox()?.[0];
}

it("gets a page ready when the cursor rests on what opens it", async () => {
  const { x, width } = (await rested())!;
  calls.length = 0;
  mouse("hover", icons.edge!);
  await run(300);
  expect(ask("dock_warm")).toBeUndefined();
  mouse("hover", x + width - 40);
  await run(60);
  expect(ask("dock_warm")).toBeUndefined();
  await run(120);
  expect(ask("dock_warm")).toEqual({ n: 0, what: "menu" });
  calls.length = 0;
  mouse("hover", x + width - 41);
  await run(300);
  expect(ask("dock_warm")).toBeUndefined();
  feed(300, 10, false);
  await run(900);
});

it("names an app after a moment, and the next one at once", async () => {
  mouse("hover", icons.edge!);
  await run(300);
  expect(said(TIP)).toEqual([]);
  await run(400);
  expect(said(TIP)).toEqual(["Edge", " · 2"]);
  mouse("hover", icons.mail!);
  await run(200);
  expect(said(TIP)).toEqual(["Mail"]);
  feed(icons.mail!, 20, false);
  await run(300);
  expect(said(TIP)).toEqual([]);
});

it("moves a dragged app past its neighbours and keeps the new order", async () => {
  mouse("down", icons.files!);
  await run(30);
  for (let x = 0; x <= 80; x += 8) {
    mouse("move", icons.files! + x);
    await run(16);
  }
  expect(hitbox()).toEqual([{ x: 0, y: 0, width: W, height: H }]);
  mouse("up", icons.files! + 80);
  await run(1200);
  expect(ask("dock_pins_reorder")).toEqual({ order: ["edge", "mail", "files"] });
  expect(asked().map((a) => a.name)).not.toContain("dock_app_click");
  const was = { ...icons };
  feed(300, 10, false);
  await run(1000);
  learn();
  expect(icons.edge).toBe(was.files);
  expect(icons.files).toBe(was.mail);
  send("dock://apps", apps);
  await run(1200);
  learn();
  expect(icons).toEqual(was);
});

it("turns the volume with the wheel and mutes with the middle button", async () => {
  const { x, width } = (await rested())!;
  // From the end: desktop 12, clock 76, tray 28, net 28, with gaps; then the volume.
  const volume = x + width - 2 - 6 - 12 - 76 - 28 - 28 - 4 * 4 - 20;
  mouse("hover", volume);
  await run(20);
  send("dock-0:pointer://wheel", 120);
  send("dock-0:pointer://wheel", 120);
  await run(60);
  expect(asked().filter((a) => a.name === "dock_volume").map((a) => a.args)).toEqual([{ delta: 0.02 }]);
  mouse("middle", volume);
  await run(20);
  expect(ask("dock_volume")).toEqual({ toggleMute: true });
  send("dock://stats", { cpu: 7, ram: 41, gpu: null, volume: 60, muted: true });
  await run(50);
  expect(said(STATS)).toEqual(["7%", "41%", "Off"]);
  send("dock://stats", { cpu: 7, ram: 41, gpu: 3, volume: 60, muted: false });
  await run(50);
});

it("makes room for a song, opens it on the island and lets it be dragged away", async () => {
  send("media://state", song);
  await run(1200);
  expect(said(MUSIC).slice(0, 3)).toEqual(["Golden Hour", "JVKE", "SPOTIFY"]);
  const { x, width } = (await rested())!;
  // Left of weather (44 + "28°") and the four stats.
  let pill = 0;
  for (let at = x + width; at > x && !pill; at -= 20) {
    calls.length = 0;
    await click(at);
    send("dock://menu", false);
    if (names().includes("open_island_page")) pill = at;
  }
  expect(pill).toBeGreaterThan(0);
  expect(core.last("open_island_page")).toEqual({ page: "media" });
  mouse("down", pill);
  mouse("move", pill + 12);
  await run(20);
  expect(ask("dock_player_detach")).toMatchObject({ n: 0 });
  mouse("up", pill + 12);
  set("dock.playerDetached", "1");
  await run(1200);
  expect(said(MUSIC)).toEqual([]);
  set("dock.playerDetached", "0");
  send("media://state", { ...song, available: false, title: "" });
  await run(1200);
});

it("stretches the Start button, and back with a double click", async () => {
  const { x } = (await rested())!;
  const edge = x + 2 + 6 + 2 + 48 - 4;
  mouse("hover", edge);
  await run(20);
  expect(core.last("cursor_sizing")).toEqual({ on: true });
  mouse("down", edge);
  mouse("move", edge + 20);
  await run(60);
  mouse("up", edge + 20);
  await run(60);
  expect(ask("settings_set")).toMatchObject({ key: "dock.startWidth", value: "88" });
  const wide = edge + 20;
  await run(600);
  await click(wide);
  await click(wide);
  expect(ask("settings_set")).toMatchObject({ value: "48" });
});

it("tucks away, comes back at the edge and stays for a menu", async () => {
  feed(300, 10, false);
  set("dock.autohide", "1");
  await run(2000);
  expect(hitbox()).toEqual([]);
  const before = core.presents;
  await run(3000);
  // Hidden, even the pet rests.
  expect(core.presents).toBe(before);
  feed(900, H - 1, false);
  await run(500);
  expect(hitbox()).toHaveLength(1);
  send("dock://menu", true);
  feed(900, 10, false);
  await run(1500);
  expect(hitbox()).toHaveLength(1);
  send("dock://menu", false);
  await run(1500);
  expect(hitbox()).toEqual([]);
  send("dock://peek");
  await run(700);
  expect(hitbox()).toHaveLength(1);
  await run(1700);
  expect(hitbox()).toEqual([]);
  set("dock.autohide", "0");
  await run(600);
  expect(hitbox()).toHaveLength(1);
});

it("puts what doesn't fit behind a number", async () => {
  set("dock.maxApps", "2");
  await run(900);
  expect(said(APPS)).toEqual(["+2"]);
  set("dock.maxApps", "0");
  await run(900);
});

it("stands on a side with icons only", async () => {
  set("dock.position", "left");
  send("dock://window", { n: 0, scale: 1, visible: true, w: H, h: 1080 });
  await run(1200);
  expect([SEARCH, WEATHER, STATS].flatMap(said)).toEqual([]);
  const [b] = hitbox()!;
  // Against the left edge, taller than wide.
  expect(b!.x).toBeLessThan(12);
  expect(b!.height).toBeGreaterThan(b!.width * 2);
  const r = (core.last("dock_icon_rects") as { rects: [string, number[]][] }).rects;
  const at = r.find(([id]) => id === "mail")![1];
  await click(at[0]! + 14, at[1]! + 16);
  expect(ask("dock_app_click")).toMatchObject({ id: "mail" });
  set("dock.position", "bottom");
  send("dock://window", { n: 0, scale: 1, visible: true, w: W, h: H });
  await run(1200);
});

it("reads right to left in Arabic", async () => {
  set("lang", "ar");
  await run(1200);
  learn();
  expect(icons.files!).toBeGreaterThan(icons.edge!);
  set("lang", "en");
  await run(600);
});

it("stops everything when the last dock closes", async () => {
  send("dock://gone", 0);
  calls.length = 0;
  await run(6 * 60_000);
  expect(asked().map((a) => a.name)).not.toContain("net_wifi");
});
