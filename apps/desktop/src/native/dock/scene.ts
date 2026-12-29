import { BUDGETS, PetEngine, PetPlay, type PetKind } from "@cloudy/pet-rig";
import { BUMP_LIFT, FOLLOW, RISE, clampBump, overBar } from "../../dock/bulge";
import { BAR_PEAK, ICON, LIFT, PEAK, SLOT, readLevel, tipLift } from "../../dock/magnify";
import { boxToPhys, logicalSize, sideId, sideOf, toLogical, toPhys, type Box, type Side } from "../../dock/orient";
import { COLORFUL, dockTheme, glassVariant, withAmbience } from "../../dock/themes";
import type { DockApp } from "../../dock/useDock";
import { chooseBudget, glassDelay, type PerfMode } from "../../lib/budget";
import { mainPetFocus } from "../../lib/petFocus";
import { isRtl, resolveLang } from "../../lib/strings";
import { ask } from "../ask";
import { NativeContext, NativePath, epoch, host } from "../canvas";
import { call, type Point } from "../core";
import { Memory } from "../island/pen";
import { Spring, sprung } from "../motion";
import { Row, StartPicture, type Slot } from "./apps";
import type { DockData } from "./data";
import { Inks, Quill, wide, type Zone } from "./ink";
import { BAR_H, BOTTOM_GAP, ITEM_H, layOut, type Layout, type Plan, type Room } from "./layout";
import { Tweens } from "./tween";
import { say, type Word } from "./words";
import * as widgets from "./widgets";

/** One monitor's dock: the same shapes and rules as dock/DockWindow.tsx. */

/** How far the bar slides away when it hides, how long that takes and when it starts. */
const HIDE = { shift: BAR_H + BOTTOM_GAP + 24, ms: 380, after: 600, first: 1200, peek: 900 };
const START = { min: 40, max: 260, usual: 48, side: 36 };
const START_MS = 160;
const PET = 34;
/** Dragged this far, the music leaves the bar; an app icon starts to move. */
const DETACH = 8;
const PICK_UP = 3;
const MUSIC = { stiffness: 420, damping: 38 };
/** How long the cursor rests before a page is started, so passing by starts nothing. */
const WARM_MS = 120;
/** What opens a page when clicked, and which. Apps don't: they mostly just start. */
const OPENS: Record<string, "launcher" | "menu"> = { start: "launcher", search: "launcher", weather: "menu", cpu: "menu", gpu: "menu", ram: "menu", volume: "menu", net: "menu", tray: "menu", clock: "menu" };
const TIP = { wait: 420, warm: 600, out: 80 };
/** Room around the bar that the glass bends into view. */
const AROUND = { side: 28, above: 32, below: 8 };
const FIRST_LOOK = 300;

type Area = readonly [number, number, number, number];
const union = (a: Area | null, b: Area | null): Area | null => (a && b ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : (a ?? b));

const size = (a: Area) => (a[2] - a[0]) * (a[3] - a[1]);
/** Adds an area to paint. Areas that touch become one, and so do those nearly as big together as apart. */
function join(all: Area[], add: Area | null): Area[] {
  if (!add || size(add) <= 0) return all;
  let more: Area = add;
  const apart: Area[] = [];
  for (const a of all) {
    const both: Area = union(a, more)!;
    const touch = Math.min(a[2], more[2]) > Math.max(a[0], more[0]) && Math.min(a[3], more[3]) > Math.max(a[1], more[1]);
    if (touch || size(both) < (size(a) + size(more)) * 1.2) more = both;
    else apart.push(a);
  }
  // A bigger area may reach one it did not touch before.
  return apart.length < all.length && apart.length ? join(apart, more) : [...apart, more];
}

/** Parts of the bar in drawing order; the bar's body is below them all. */
const SHAPE = 0;
const PARTS = ["start", "apps", "search", "music", "weather", "stats", "end", "pet", "tip"] as const;
type PartName = (typeof PARTS)[number];

class Part {
  readonly ctx = new NativeContext();
  readonly memory = new Memory(0);
  readonly tweens = new Tweens();
  drawn: Area | null = null;
  dirty = true;
  due = Infinity;
}

interface Press {
  zone: Zone | null;
  /** Along the bar and across it, window units. */
  at: Point;
  /** Of the pointer in the window, not turned. */
  raw: Point;
  done?: boolean;
}

export interface Pointer extends Point {
  inX: number;
  inY: number;
}

export class DockScene {
  private scale = 1;
  private size: [number, number] = [0, 0];
  private visible = false;
  /** Shown to the user at least once. */
  private ready = false;
  private born = host().now();

  private side: Side = "bottom";
  private readonly inks = new Inks();
  private readonly parts = Object.fromEntries(PARTS.map((n) => [n, new Part()])) as Record<PartName, Part>;
  private readonly shape = new NativeContext();
  private shapeDrawn: Area | null = null;
  private readonly pinned = new Row();
  private readonly running = new Row();
  private listed = false;
  private overflow: DockApp[] = [];
  private order: string[] = [];
  private readonly music = new Spring(0, 0, 0.002, 0.02);
  private musicSeen = false;
  private layout: Layout | null = null;
  private last = 0;
  private due = 0;
  private epoch = -1;
  private touched = true;
  private whole = true;

  private cursor: Point | null = null;
  private under: string | null = null;
  private press: Press | null = null;
  private drag: { slot: Slot; grab: number; x: number; moved: boolean } | null = null;
  private stretch: { from: number; width: number; now: number } | null = null;
  private lastHandle = -1e9;
  private wheelAt = -1e9;
  private sizing = false;

  private readonly bumpX = new Spring(0, 0, 0.01, 0.01);
  private readonly bump = new Spring(0, 0, 0.004, 0.02);

  private menu = false;
  private launcher = false;
  private away = false;
  private autohide = false;
  private hideTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private readonly slide = new Tweens();

  private tip: { zone: string; text: string; extra: string; at: number } | null = null;
  private oldTip: { text: string; extra: string; x: number; left: number } | null = null;
  private tipTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private warmTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private tipLeft = -1e9;

  private readonly glass = { id: -1, at: [0, 0, 0, 0] as Area, same: 0, timer: 0 as ReturnType<typeof setTimeout> | 0, on: false, still: false, blind: false, seen: false, bright: false, judged: -1e9 };
  private pet: { engine: PetEngine; play: PetPlay; kind: PetKind; seen: number } | null = null;
  private picture: StartPicture | null = null;
  private told = { boxes: "", anchor: "", icons: "", label: "" };
  private iconsTimer: ReturnType<typeof setTimeout> | 0 = 0;

  constructor(
    readonly n: number,
    private readonly data: DockData,
  ) {
    if (data.settings["dock.autohide"] === "1") this.hideTimer = setTimeout(() => this.tuck(), HIDE.first);
    this.autohide = data.settings["dock.autohide"] === "1";
  }

  /** The surface this dock is drawn on (DOCK in src-tauri/src/native.rs). */
  private get surface(): number {
    return 3 + this.n;
  }

  close(): void {
    [this.hideTimer, this.tipTimer, this.warmTimer, this.glass.timer, this.iconsTimer].forEach((t) => clearTimeout(t));
    this.picture?.release();
    if (this.glass.id >= 0) host().drop(this.glass.id);
  }

  // --------------------------------------------------------------- settings

  private get s() {
    return this.data.settings;
  }
  private get calm(): boolean {
    return this.data.machine.reducedMotion;
  }
  private get saver(): boolean {
    const m = this.data.machine;
    return chooseBudget((this.s["perf.mode"] ?? "auto") as PerfMode, m.battery, m.cores, m.memory) === BUDGETS.saver;
  }
  /** Apps, search, music, load and clock; otherwise icons only. */
  private get bar(): boolean {
    return this.side === "bottom" && this.s["dock.layout"] !== "mac";
  }
  private get peak(): number {
    const level = this.calm ? "off" : readLevel(this.s["dock.magnify"]);
    return level === "off" ? 1 : Math.min(PEAK[level], this.bar ? BAR_PEAK : Infinity);
  }
  /** How far a swollen icon reaches above the bar. */
  private get rise(): number {
    return this.peak > 1 ? Math.ceil((this.peak - 1) * (LIFT + ICON)) + 6 : 4;
  }
  private get lang() {
    return resolveLang(this.s.lang, this.data.machine.locale);
  }
  private readonly say = (w: Word, vars?: Record<string, number>) => say(this.s.lang, this.data.machine.locale, w, vars);
  /** Something holds the bar in place. */
  private get keep(): boolean {
    return this.menu || this.launcher || !!this.press || !!this.drag || !!this.stretch;
  }
  private get hidden(): boolean {
    return this.autohide && this.away && !this.keep;
  }
  private get startWidth(): number {
    return this.side !== "bottom" ? START.side : (this.stretch?.now ?? (Number(this.s["dock.startWidth"]) || START.usual));
  }
  /** Width and height of the frame everything is laid out in, as if at the bottom. */
  private get frameSize(): [number, number] {
    return logicalSize(this.side, ...this.size);
  }
  private get y0(): number {
    return this.frameSize[1] - BOTTOM_GAP - BAR_H;
  }
  private get box(): Box {
    const l = this.layout;
    return { x0: l?.x0 ?? 0, x1: l?.x1 ?? 0, y0: this.y0, y1: this.y0 + BAR_H };
  }

  private readonly scenery = (): widgets.Scene => ({ data: this.data, act: this.act, colorful: COLORFUL.has(this.inks.theme.id), say: this.say });

  private readonly act: widgets.Acts = {
    menu: (kind, room, tab) => this.openMenu(kind, room.x + room.w / 2, tab),
    launcher: () => {
      const [x, y] = toPhys(this.side, this.frameSize[1], this.box.x0 + 6, this.y0);
      this.send("dock_toggle_launcher", { x, y });
    },
    song: () => {
      if (this.s["island.enabled"] !== "0" && this.s["app.mode"] !== "pet") call("open_island_page", { page: "media" });
    },
    media: (type) => void ask("media_command", { command: { type } }).catch(() => undefined),
    volume: (change) => void ask("dock_volume", change).catch(() => undefined),
    desktop: () => void ask("dock_show_desktop").catch(() => undefined),
  };

  private send(name: string, args: Record<string, unknown>, failed?: () => void): void {
    ask(name, { n: this.n, ...args }).catch((e: Error) => {
      host().log(`${name}: ${e.message}`);
      failed?.();
    });
  }

  /** Menus hang from the bar's inner edge, at `x` along it. */
  private openMenu(kind: "app" | "start" | "bar" | "tray" | "more" | "calendar" | "volume" | "stats" | "weather", x: number, appId?: string): void {
    const [ax, ay] = toPhys(this.side, this.frameSize[1], x, this.y0);
    this.setMenu(true);
    this.send("dock_menu_open", { kind, x: ax, y: ay, appId: appId ?? null }, () => this.setMenu(false));
  }

  // ----------------------------------------------------------------- events

  window({ scale, visible, w, h }: { scale: number; visible: boolean; w: number; h: number }): void {
    if (visible && !this.visible) {
      this.last = host().now();
      Object.assign(this.glass, { same: 0, blind: false });
    }
    if (visible) this.ready = true;
    if (!visible && this.visible) this.leave();
    if (w !== this.size[0] || h !== this.size[1] || scale !== this.scale) this.told = { ...this.told, boxes: "", anchor: "", icons: "" };
    [this.scale, this.visible, this.size] = [scale, visible, [w, h]];
    this.whole = this.touched = true;
    this.look();
  }

  /** Something it shows changed. */
  touch(what: "all" | "apps" | "widgets" = "all"): void {
    this.touched = true;
    if (what !== "widgets") for (const n of ["start", "apps", "pet"] as const) this.parts[n].dirty = true;
    if (what !== "apps") for (const n of ["search", "music", "weather", "stats", "end"] as const) this.parts[n].dirty = true;
  }

  setMenu(on: boolean): void {
    this.menu = on;
    if (on) this.dropTip();
    this.released();
  }

  setLauncher(on: boolean): void {
    this.launcher = on;
    if (on) this.reveal();
    this.released();
  }

  /** Something pours into the dock: come up, then tuck away again. */
  peekOut(): void {
    this.reveal();
    if (!this.autohide) return;
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.tuck(), HIDE.after + HIDE.peek);
  }

  wallpaper(): void {
    Object.assign(this.glass, { still: false, blind: false });
    this.look();
  }

  // -------------------------------------------------------------- auto-hide

  private tuck(): void {
    this.hideTimer = 0;
    if (this.keep || !this.autohide) return;
    this.away = true;
    this.leave();
    this.refresh();
  }

  private reveal(): void {
    clearTimeout(this.hideTimer);
    this.hideTimer = 0;
    if (!this.away) return;
    this.away = false;
    call("hurry", { ms: HIDE.ms + 60 });
    this.refresh();
  }

  /** Coming, going or held: everything may look different. */
  private refresh(): void {
    this.touched = true;
    this.look();
  }

  /** A menu, the launcher or a drag ended: tuck away unless the cursor is on the bar. */
  private released(): void {
    this.refresh();
    if (!this.autohide || this.keep || this.away || this.hideTimer) return;
    const [p, b] = [this.cursor, this.box];
    if (!p || !this.beside(p, b)) this.hideTimer = setTimeout(() => this.tuck(), HIDE.after);
  }

  private beside(p: Point, b: Box): boolean {
    return p.x >= b.x0 - 24 && p.x <= b.x1 + 24 && p.y >= b.y0 - 40 && p.y <= this.frameSize[1] + 2;
  }

  private edge(p: Point): void {
    if (!this.autohide) return;
    const [w, h] = this.frameSize;
    const atEdge = p.x >= 0 && p.x <= w && p.y >= h - 3;
    if (atEdge) this.reveal();
    else if (this.keep || (!this.away && this.beside(p, this.box))) {
      clearTimeout(this.hideTimer);
      this.hideTimer = 0;
    } else if (!this.away && !this.hideTimer) this.hideTimer = setTimeout(() => this.tuck(), HIDE.after);
  }

  // ---------------------------------------------------------------- pointer

  private logical(x: number, y: number): Point {
    const [lx, ly] = toLogical(this.side, this.frameSize[1], x, y);
    return { x: lx, y: ly };
  }

  /** From the core, wherever the cursor is; far off means it left. */
  feed(c: Point & { inside: boolean }): void {
    if (!this.layout) return;
    const p = this.logical(c.x, c.y);
    const [w, h] = this.size;
    const gone = c.x < -100 || c.y < -100 || c.x > w + 100 || c.y > h + 100;
    this.cursor = gone ? null : p;
    this.edge(p);
    if (!c.inside && !this.press) this.point(null);
    this.follow();
  }

  /** The window's own mouse moves, as often as the mouse reports. */
  hover(p: Pointer): void {
    this.cursor = this.logical(p.inX, p.inY);
    if (this.hidden) return;
    this.point(this.cursor);
    this.follow();
  }

  private leave(): void {
    this.cursor = null;
    this.point(null);
    this.follow();
  }

  private zones(): Zone[] {
    return PARTS.flatMap((n) => this.parts[n].memory.spots as Zone[]);
  }

  private hit(p: Point): Zone | null {
    // The last one drawn is on top.
    return this.zones().reverse().find((z) => p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h) ?? null;
  }

  private partOf(id: string): PartName {
    if (id.startsWith("app:") || id === "more") return "apps";
    if (id.startsWith("start")) return "start";
    if (id.startsWith("music")) return "music";
    if (id === "search" || id === "weather") return id;
    return id === "cpu" || id === "gpu" || id === "ram" || id === "volume" ? "stats" : "end";
  }

  private point(p: Point | null): void {
    const zone = p && !this.drag?.moved ? this.hit(p) : null;
    const id = zone?.id ?? null;
    const sizing = id === "start-handle" || !!this.stretch;
    if (sizing !== this.sizing) call("cursor_sizing", { on: (this.sizing = sizing) });
    if (id === this.under) return;
    for (const one of [this.under, id]) if (one) this.parts[this.partOf(one)].dirty = true;
    this.under = id;
    this.touched = true;
    this.hint(zone);
    this.warm(id);
  }

  /** The cursor rests on something that opens a page: have the page ready by the time it is pressed. */
  private warm(id: string | null): void {
    clearTimeout(this.warmTimer);
    const what = id === null ? undefined : OPENS[id];
    if (what && !this.menu && !this.launcher) this.warmTimer = setTimeout(() => this.send("dock_warm", { what }), WARM_MS);
  }

  /** The bulge and the swelling icons go after the cursor. */
  private follow(): void {
    const [c, b] = [this.cursor, this.box];
    const on = !this.hidden && !this.menu && this.s["dock.bulge"] !== "0" && !this.calm && b.x1 > b.x0;
    const over = on && (!!this.stretch || (!!c && overBar(c, b)));
    if (over && c) {
      const to = clampBump(c.x, b);
      // Rising from flat: start under the cursor instead of sliding in.
      if (this.bump.x < 0.04) this.bumpX.snap(to);
      this.bumpX.to = to;
    }
    this.bump.to = over ? 1 : 0;
    if (over || !this.bump.still || this.swelling !== null) this.touched = true;
    const was = this.swelling;
    const busy = this.menu || this.launcher || !!this.stretch || !!this.drag?.moved || this.press?.zone?.id === "music";
    const near = !!c && this.peak > 1 && !this.hidden && !busy && c.x >= b.x0 - 8 && c.x <= b.x1 + 8 && c.y >= b.y0 - this.rise && c.y <= this.frameSize[1];
    this.swelling = near ? c.x : null;
    if (this.swelling !== null || was !== null) this.touched = true;
  }
  /** Where along the bar the icons swell. */
  private swelling: number | null = null;

  down(p: Pointer): void {
    const at = this.logical(p.inX, p.inY);
    this.cursor = at;
    this.point(at);
    const zone = this.hit(at);
    this.press = { zone, at, raw: { x: p.inX, y: p.inY } };
    clearTimeout(this.hideTimer);
    this.hideTimer = 0;
    if (zone) this.parts[this.partOf(zone.id)].dirty = true;
    const slot = zone?.id.startsWith("app:") ? this.slot(zone.id.slice(4)) : null;
    slot?.press(!this.calm);
    if (zone?.id === "start-handle") {
      const now = host().now();
      const twice = now - this.lastHandle < 500;
      this.lastHandle = twice ? -1e9 : now;
      if (twice) {
        this.saveStart(START.usual);
        this.press.done = true;
      } else this.stretch = { from: at.x, width: this.startWidth, now: this.startWidth };
    } else if (slot && this.side === "bottom" && this.pinned.slots.includes(slot)) {
      const room = this.layout?.at.get(zone!.id);
      this.drag = { slot, grab: at.x - (room ? room.x + room.w / 2 : at.x), x: at.x, moved: false };
    }
    call("hurry", { ms: 300 });
    this.follow();
    this.touched = true;
  }

  move(p: Pointer): void {
    const press = this.press;
    if (!press || press.done) return;
    const at = this.logical(p.inX, p.inY);
    this.cursor = at;
    const far = Math.hypot(at.x - press.at.x, at.y - press.at.y);
    call("hurry", { ms: 200 });
    if (this.stretch) {
      // The bar is centred, so the button grows both ways: twice the distance keeps the edge under the cursor.
      const s = this.stretch;
      if (far > 0) this.lastHandle = -1e9;
      s.now = Math.round(Math.min(START.max, Math.max(START.min, s.width + (at.x - s.from) * 2 * (isRtl(this.lang) ? -1 : 1))));
      this.touch("apps");
    } else if (press.zone?.id === "music" && far >= DETACH) {
      press.done = true;
      this.send("dock_player_detach", { grabX: press.at.x - press.zone.x, grabY: press.at.y - press.zone.y });
    } else if (this.drag) {
      if (!this.drag.moved && far > PICK_UP) {
        this.drag.moved = this.drag.slot.dragged = true;
        this.drag.slot.press(false);
        this.dropTip();
      }
      this.drag.x = at.x;
    } else {
      // Let go outside and nothing happens: show it.
      this.point(at);
    }
    this.follow();
    this.touched = true;
  }

  /** Keeps a dragged icon under the cursor and moves it past its neighbours. True: they changed places. */
  private carry(l: Layout): boolean {
    const d = this.drag;
    const room = d?.moved && l.at.get(`app:${d.slot.id}`);
    if (!d || !room) return false;
    const list = this.pinned.slots;
    const mid = (r: Room) => r.x + r.w / 2;
    const before = d.slot.off.x;
    d.slot.off.snap(d.x - d.grab - mid(room));
    this.parts.apps.dirty ||= d.slot.off.x !== before;
    for (const way of [1, -1]) {
      const i = list.indexOf(d.slot);
      const step = isRtl(this.lang) ? -way : way;
      const next = list[i + step];
      const other = next && l.at.get(`app:${next.id}`);
      if (!next || !other || next.leaving) continue;
      if (way > 0 ? room.x + room.w + d.slot.off.x <= mid(other) : room.x + d.slot.off.x >= mid(other)) continue;
      [list[i], list[i + step]] = [next, d.slot];
      // The neighbour slides over from where it was.
      next.off.snap(next.off.x + way * room.w);
      next.off.to = 0;
      const shown = list.filter((s) => !s.leaving).map((s) => s.id);
      this.order = [...shown, ...this.order.filter((id) => !shown.includes(id))];
      return true;
    }
    return false;
  }

  up(p: Pointer): void {
    const press = this.press;
    if (!press) return;
    const at = this.logical(p.inX, p.inY);
    this.cursor = at;
    const { drag, stretch } = this;
    this.letGo();
    if (drag?.moved) {
      this.data.reorder(this.order);
    } else if (stretch) {
      if (stretch.now !== stretch.width) this.saveStart(stretch.now);
    } else if (!press.done && press.zone && this.hit(at)?.id === press.zone.id) press.zone.click?.();
    this.point(at);
    this.follow();
    this.released();
  }

  /** The mouse was taken away, by a menu or another window. */
  cancel(): void {
    if (!this.press) return;
    if (this.drag?.moved) this.listed = false;
    this.letGo();
    this.released();
  }

  private letGo(): void {
    if (this.press?.zone) this.parts[this.partOf(this.press.zone.id)].dirty = true;
    for (const s of [...this.pinned.slots, ...this.running.slots]) s.press(false);
    if (this.drag) {
      this.drag.slot.dragged = false;
      this.drag.slot.off.to = 0;
    }
    this.press = this.drag = this.stretch = null;
    this.touch("apps");
  }

  rightClick(p: Pointer): void {
    const at = this.logical(p.inX, p.inY);
    const zone = this.hit(at);
    const b = this.box;
    if (zone) zone.menu?.();
    else if (at.x >= b.x0 && at.x <= b.x1 && at.y >= b.y0) this.openMenu("bar", at.x);
  }

  middle(p: Pointer): void {
    this.hit(this.logical(p.inX, p.inY))?.middle?.();
  }

  wheel(up: number): void {
    const zone = this.cursor && this.hit(this.cursor);
    const now = host().now();
    if (!zone?.wheel || up === 0 || now - this.wheelAt < 40) return;
    this.wheelAt = now;
    zone.wheel(up > 0);
  }

  private saveStart(w: number): void {
    const value = String(w);
    // Shown at once; the core's own news about it follows.
    this.data.settings = { ...this.s, "dock.startWidth": value };
    this.send("settings_set", { key: "dock.startWidth", value });
    this.touch("apps");
  }

  // ------------------------------------------------------------------- tips

  private hint(zone: Zone | null): void {
    clearTimeout(this.tipTimer);
    this.dropTip();
    const app = zone?.id.startsWith("app:") ? this.slot(zone.id.slice(4))?.app : undefined;
    const text = app?.name ?? zone?.hint;
    if (!zone || !text || this.press) return;
    const extra = app && app.windows.length > 1 ? ` · ${app.windows.length}` : "";
    const warm = host().now() - this.tipLeft < TIP.warm;
    this.tipTimer = setTimeout(
      () => {
        if (this.menu || this.hidden) return;
        this.tip = { zone: zone.id, text, extra, at: host().now() };
        this.parts.tip.dirty = this.touched = true;
      },
      warm ? 0 : TIP.wait,
    );
  }

  private dropTip(): void {
    clearTimeout(this.tipTimer);
    if (!this.tip) return;
    const now = host().now();
    const x = this.tipX(this.tip.zone);
    this.oldTip = x === null ? null : { text: this.tip.text, extra: this.tip.extra, x, left: now };
    this.tip = null;
    this.tipLeft = now;
    this.parts.tip.dirty = this.touched = true;
  }

  private tipX(zone: string): number | null {
    const r = this.layout?.at.get(zone);
    return r ? r.x + r.w / 2 : null;
  }

  // ------------------------------------------------------------------- apps

  private slot(id: string): Slot | null {
    return [...this.pinned.slots, ...this.running.slots].find((s) => s.id === id) ?? null;
  }

  /** Pins first, then running apps; what doesn't fit goes behind "+N". */
  private list(): void {
    const apps = this.data.apps;
    if (!apps || this.drag?.moved) return;
    const pins = apps.filter((a) => a.pinned);
    const others = apps.filter((a) => !a.pinned);
    this.order = pins.map((a) => a.id);
    const most = Number(this.s["dock.maxApps"]) || 0;
    const cap = most ? Math.min(pins.length, most) : pins.length;
    const rest = most ? Math.max(0, most - cap) : others.length;
    this.overflow = [...pins.slice(cap), ...others.slice(rest)];
    const first = !this.listed;
    // Someone else changed the order: icons slide to their new places.
    const was = first || !this.layout ? null : new Map(this.pinned.slots.map((s) => [s.id, this.layout!.at.get(`app:${s.id}`)?.x]));
    this.pinned.set(pins.slice(0, cap), first);
    this.running.set(others.slice(0, rest), first);
    this.listed = true;
    this.moved = was;
  }
  private moved: Map<string, number | undefined> | null = null;

  private activate(slot: Slot): void {
    const r = this.layout?.at.get(`app:${slot.id}`);
    if (!r) return;
    slot.launch(host().now());
    const b = this.iconBox(r);
    const genie = this.s["dock.genie"] !== "0" && !this.calm && !this.saver;
    this.send("dock_app_click", { id: slot.id, icon: b, genie });
    this.touch("apps");
  }

  /** Where a window pours into: left, top, width, height in the window. */
  private iconBox(r: Room): [number, number, number, number] {
    const cx = r.x + r.w / 2;
    const b = boxToPhys(this.side, this.frameSize[1], { x0: cx - SLOT / 2, x1: cx + SLOT / 2, y0: this.y0 + 6, y1: this.y0 + 6 + ITEM_H });
    return [b.x0 + 4, b.y0 + 4, b.x1 - b.x0 - 8, b.y1 - b.y0 - 8];
  }

  // ----------------------------------------------------------------- frames

  private settle(now: number): void {
    const s = this.s;
    const side = sideOf(s["dock.position"]);
    if (side !== this.side) {
      this.side = side;
      this.whole = true;
      this.told = { boxes: "", anchor: "", icons: "", label: "" };
      this.leave();
    }
    const hide = s["dock.autohide"] === "1";
    if (hide !== this.autohide) {
      this.autohide = hide;
      this.away = false;
      clearTimeout(this.hideTimer);
      this.hideTimer = hide ? setTimeout(() => this.tuck(), HIDE.first) : 0;
    }
    const { media, art } = this.data;
    const tint = s["dock.ambience"] !== "0" && media.available && media.playing ? (art?.tint ?? null) : null;
    this.inks.wear(withAmbience(glassVariant(dockTheme(s["dock.theme"]), this.glass.bright ? 1 : 0), tint), now, this.calm);
    this.list();
    const playing = this.bar && media.available && s["dock.playerDetached"] !== "1";
    this.music.to = playing ? 1 : 0;
    if (!this.musicSeen || this.calm) this.music.snap();
    this.musicSeen = true;
    const name = s["dock.startImage"] ?? "";
    if (name !== (this.picture?.name ?? "")) {
      this.picture?.release();
      this.picture = name ? new StartPicture(name) : null;
      this.parts.pet.dirty = true;
    }
    const label = this.say("dock.label");
    if (label !== this.told.label) call("dock_label", { n: this.n, label: (this.told.label = label) });
  }

  private plan(flat: boolean): Plan {
    const size = (s: Slot) => ({ id: s.id, here: s.here, k: flat ? 1 : s.k });
    const scene = this.scenery();
    return {
      start: this.startWidth,
      pinned: this.pinned.slots.map(size),
      running: this.running.slots.map(size),
      more: this.overflow.length > 0,
      bar: this.bar
        ? {
            music: this.music.x,
            weather: this.s["dock.weather"] === "0" ? 0 : widgets.weatherWidth(scene),
            stats: widgets.stats(scene),
            net: !!this.data.wifi,
          }
        : null,
      spread: !this.bar,
      mirrored: isRtl(this.lang),
    };
  }

  /** Draws whatever is due. Milliseconds until the next frame, or -1 to sleep. */
  frame(now: number): number {
    if (!this.size[0] || (this.ready && !this.visible)) return -1;
    const stale = this.epoch !== epoch;
    if (!this.touched && !stale && now < this.due - 1) return this.due - now;
    const passed = Math.min(0.05, Math.max(0, now - this.last) / 1000);
    this.last = now;
    if (stale) this.whole = true;
    this.epoch = epoch;
    if (this.touched || this.whole) this.settle(now);
    this.touched = false;

    // --- what moves
    let moving = this.inks.step(now);
    const fading = moving;
    const width = this.frameSize[0];
    const flat = this.bar ? null : layOut(this.plan(true), width);
    let apps = false;
    for (const slot of [...this.pinned.slots, ...this.running.slots]) {
      const r = (flat ?? this.layout)?.at.get(`app:${slot.id}`);
      const reach = this.swelling === null || !r ? null : this.swelling - (r.x + r.w / 2);
      apps = slot.step(passed, now, reach, this.peak, this.calm) || apps;
    }
    if (this.pinned.sweep() || this.running.sweep()) apps = true;
    if (!this.music.still) {
      this.music.step(passed, MUSIC);
      moving = true;
    }
    let bulging = false;
    for (const [s, setup] of [[this.bumpX, FOLLOW], [this.bump, RISE]] as const) {
      if (s.still) continue;
      s.step(passed, setup);
      bulging = true;
    }
    const shift = this.calm ? (this.hidden ? HIDE.shift : 0) : this.slide.go("y", this.hidden ? HIDE.shift : 0, now, HIDE.ms);
    const sliding = shift !== (this.hidden ? HIDE.shift : 0);
    moving ||= apps || sliding;

    // --- where everything is
    const old = this.layout;
    let l = layOut(this.plan(false), width);
    if (this.carry(l)) {
      l = layOut(this.plan(false), width);
      this.carry(l);
      apps = moving = true;
    }
    this.layout = l;
    const resizing = sliding || !this.music.still || [...this.pinned.slots, ...this.running.slots].some((s) => s.resizing(!this.bar));
    if (!resizing) {
      // At rest its edges sit on whole pixels.
      const round = (v: number) => Math.round(v * this.scale) / this.scale;
      const by = round(l.x0) - l.x0;
      l.x0 += by;
      l.x1 = round(l.x1 + by);
      for (const r of l.at.values()) r.x += by;
    }
    if (this.moved) {
      for (const s of this.pinned.slots) {
        const [from, to] = [this.moved.get(s.id), l.at.get(`app:${s.id}`)?.x];
        // Only those that changed places, not a bar that grew.
        if (from !== undefined && to !== undefined && Math.abs(from - to) > SLOT * 0.9 && !this.calm) {
          s.off.snap(from - to);
          s.off.to = 0;
          apps = moving = true;
        }
      }
      this.moved = null;
    }
    const placed = !old || shift !== this.shift || !sameLayout(old, l);
    this.shift = shift;
    const y = this.y0 + shift;

    // --- draw
    let dirty: Area[] = [];
    if (placed || bulging || fading || this.whole || this.glassNew) dirty = join(dirty, this.drawShape(l, y, bulging && !placed && !fading && !this.whole && !this.glassNew));
    this.glassNew = false;
    for (const n of PARTS) {
      const part = this.parts[n];
      if (apps && (n === "apps" || (n === "tip" && this.tip))) part.dirty = true;
      if (!(part.dirty || placed || fading || this.whole || now >= part.due - 1)) continue;
      part.dirty = false;
      dirty = join(dirty, this.drawPart(n, part, l, y, now));
    }
    const [w, h] = this.size;
    if (this.whole) dirty = [[0, 0, Math.ceil(w * this.scale), Math.ceil(h * this.scale)]];
    this.whole = false;
    for (const a of dirty) host().present(this.surface, ...a);

    let wait = moving || bulging ? 0 : Infinity;
    for (const n of PARTS) wait = Math.min(wait, this.parts[n].due - now);
    this.report(l, resizing);
    this.watch();
    if (!this.ready) wait = Math.min(wait, this.open(now));
    // Swelling icons and drags follow the hand without rests in between.
    if (apps || bulging || sliding) call("hurry", { ms: 60 });
    // Parts take turns: a frame is at least this long.
    wait = Math.max(wait, this.saver ? 16 : 8);
    this.due = now + Math.min(wait, 60_000);
    return Math.max(0, this.due - host().now());
  }
  private shift = 0;
  private glassNew = false;

  /** Shows the window once there is something to see. Glass waits a moment for its first look. */
  private open(now: number): number {
    const left = this.wantsGlass && !this.glass.seen ? FIRST_LOOK - (now - this.born) : 0;
    if (left > 0) return left;
    this.ready = true;
    // Asked for once; the window's own news say when it is really there.
    call("dock_ready", { n: this.n });
    return Infinity;
  }

  // ---------------------------------------------------------------- drawing

  /** Pixels a box of the layout covers in the window. */
  private pixels(b: Box): Area {
    const p = boxToPhys(this.side, this.frameSize[1], b);
    const [s, [w, h]] = [this.scale, this.size];
    return [Math.max(0, Math.floor(p.x0 * s)), Math.max(0, Math.floor(p.y0 * s)), Math.min(Math.ceil(w * s), Math.ceil(p.x1 * s)), Math.min(Math.ceil(h * s), Math.ceil(p.y1 * s))];
  }

  private drawShape(l: Layout, y: number, onlyBulge: boolean): Area {
    const { scale, glass: g, shape: c } = this;
    const area = this.pixels({ x0: l.x0 - 6, x1: l.x1 + 6, y0: y - BUMP_LIFT - 8, y1: y + BAR_H + 8 });
    const look = this.inks.look;
    c.begin();
    c.liquid(this.n, {
      x0: l.x0, y0: y, x1: l.x1, y1: y + BAR_H,
      bumpX: this.bumpX.x,
      bump: Math.max(0, this.bump.x),
      ...look,
      side: sideId(this.side),
      scale,
      behind: g.id,
      at: g.at,
    });
    c.commit(this.surface, SHAPE, [area[0], area[1], area[2] - area[0], area[3] - area[1]], 1);
    const was = this.shapeDrawn;
    this.shapeDrawn = area;
    const b = { x0: this.bumpX.x - BULGE_REACH, x1: this.bumpX.x + BULGE_REACH };
    const before = this.bulgeWas ?? b;
    this.bulgeWas = b;
    if (!onlyBulge) return union(was, area)!;
    // Only the risen part and where it was a moment ago changed.
    const x0 = Math.max(l.x0 - 6, Math.min(b.x0, before.x0));
    const x1 = Math.min(l.x1 + 6, Math.max(b.x1, before.x1));
    // Near a round end the side is pushed out too, all the way down.
    const ends = x0 < l.x0 + 26 || x1 > l.x1 - 26;
    return this.pixels({ x0, x1, y0: y - BUMP_LIFT - 8, y1: y + (ends ? BAR_H + 8 : 28) });
  }
  private bulgeWas: { x0: number; x1: number } | null = null;

  private drawPart(name: PartName, part: Part, l: Layout, y: number, now: number): Area | null {
    const c = part.ctx;
    const { scale, side } = this;
    const lh = this.frameSize[1];
    c.begin();
    part.memory.begin(now);
    const down = !!this.press?.zone && this.press.zone.id === this.under && !this.press.done && !this.drag?.moved;
    const pen = new Quill(c, scale, now, part.memory, this.menu ? null : this.under, down, this.inks, part.tweens, isRtl(this.lang));
    pen.calm = this.calm;
    let box: Box | null;
    if (name === "tip" || name === "pet") box = name === "tip" ? this.drawTip(pen) : this.drawPet(pen, l, y);
    else {
      c.scale(scale, scale);
      if (side === "left") c.transform(0, 1, -1, 0, lh, 0);
      else if (side === "right") c.transform(0, 1, 1, 0, 0, 0);
      box = this.drawBar(name, pen, l, y);
    }
    part.due = now + pen.wait;
    const was = part.drawn;
    part.drawn = box && box.x1 > box.x0 ? (name === "tip" ? this.window2px(box) : this.pixels(box)) : null;
    const a = part.drawn ?? [0, 0, 0, 0];
    c.commit(this.surface, 1 + PARTS.indexOf(name), [a[0], a[1], a[2] - a[0], a[3] - a[1]], part.drawn ? 1 : 0);
    return union(was, part.drawn);
  }

  private window2px(b: Box): Area {
    const s = this.scale;
    return [Math.max(0, Math.floor(b.x0 * s)), Math.max(0, Math.floor(b.y0 * s)), Math.ceil(b.x1 * s), Math.ceil(b.y1 * s)];
  }

  private drawBar(name: Exclude<PartName, "pet" | "tip">, p: Quill, l: Layout, y: number): Box | null {
    const s = this.scenery();
    const around = (a: Room, b = a): Box => ({ x0: Math.min(a.x, b.x) - 2, x1: Math.max(a.x + a.w, b.x + b.w) + 2, y0: y, y1: y + BAR_H });
    const room = l.at.get(name);
    switch (name) {
      case "start": {
        const r = room!;
        const k = 1 - 0.04 * p.glide("press", p.down && p.over === "start" ? 1 : 0, START_MS);
        p.zone({ id: "start", x: r.x, y: y + 6, w: r.w, h: ITEM_H, click: this.act.launcher, menu: () => this.openMenu("start", r.x + r.w / 2) });
        if (this.side === "bottom") p.zone({ id: "start-handle", x: p.put(r, r.w - 10, 10), y: y + 6, w: 10, h: ITEM_H, click: () => undefined });
        p.at(r.x + r.w / 2, y + 24, k, 1, () => p.box(r.x, y + 6, r.w, ITEM_H, 18, this.inks.now.well));
        this.startScale = k;
        if (k !== 1 || this.startWas !== k) this.parts.pet.dirty = true;
        this.startWas = k;
        return around(r);
      }
      case "apps":
        return this.drawApps(p, l, y);
      case "search":
        if (room) widgets.search(p, room, y, s);
        return room ? around(room) : null;
      case "music":
        if (room) widgets.music(p, room, y, this.music.x, s);
        return room ? around(room) : null;
      case "weather":
        if (room) widgets.weather(p, room, y, s);
        return room ? around(room) : null;
      case "stats": {
        if (!this.bar) return null;
        const all = widgets.stats(s);
        for (const one of all) widgets.stat(p, one, l.at.get(one.id)!, y, s);
        return around(l.at.get(all[0]!.id)!, l.at.get(all.at(-1)!.id)!);
      }
      case "end": {
        const [net, tray, clock, desktop] = ["net", "tray", "clock", "desktop"].map((n) => l.at.get(n));
        if (net) widgets.net(p, net, y, s);
        if (tray) widgets.tray(p, tray, y, s);
        if (clock) widgets.clock(p, clock, y, s);
        if (desktop) widgets.desktop(p, desktop, y, s);
        return around(net ?? tray!, desktop ?? tray!);
      }
    }
  }
  private startScale = 1;
  private startWas = 1;

  /** Turns pictures back upright where the bar stands on its side. */
  private upright(p: Quill, x: number, y: number, draw: () => void): void {
    if (this.side === "bottom") return draw();
    const c = p.ctx;
    c.save();
    c.translate(x, y);
    if (this.side === "left") c.transform(0, -1, 1, 0, 0, 0);
    else c.transform(0, 1, 1, 0, 0, 0);
    c.translate(-x, -y);
    draw();
    c.restore();
  }

  private drawApps(p: Quill, l: Layout, y: number): Box {
    const up = (cx: number, cy: number, draw: () => void) => this.upright(p, cx, cy, draw);
    const dragged = this.drag?.slot;
    const all = [...this.pinned.slots, ...this.running.slots];
    // The dragged one on top.
    for (const slot of dragged ? [...all.filter((s) => s !== dragged), dragged] : all) {
      const room = l.at.get(`app:${slot.id}`);
      if (!room) continue;
      const mid = room.x + room.w / 2;
      slot.draw(p, room, y, this.data.icons.get(slot.app.icon), this.peak === 1, up, {
        click: () => this.activate(slot),
        menu: () => this.openMenu("app", mid, slot.id),
      });
    }
    const more = l.at.get("more");
    if (more) {
      const n = this.overflow.length;
      const zone: Zone = { id: "more", x: more.x, y: y + 6, w: more.w, h: ITEM_H, hint: this.say("bar.more", { n }), click: () => this.openMenu("more", more.x + more.w / 2) };
      p.bare(zone, 12, () => {
        const text = `+${n}`;
        const cx = more.x + more.w / 2;
        up(cx, y + 24, () => p.text(text, cx - wide(text, 12.5, 600) / 2, y + 24, 12.5, 600, this.inks.now.text));
      });
    }
    const line = l.at.get("divider")!;
    p.box(line.x, y + 13, 1, 22, 0.5, this.inks.now.divider);
    // Swollen icons reach above the bar, and past their slots.
    const out = this.peak > 1 ? (this.peak - 1) * ICON : 6;
    const first = l.at.get("pinned")!;
    const last = l.at.get("divider")!;
    const over = this.drag?.moved ? 400 : 0;
    return { x0: Math.min(first.x, last.x) - out - 4 - over, x1: Math.max(first.x + first.w, last.x + 1) + out + 4 + over, y0: y - this.rise - 12, y1: y + BAR_H };
  }

  /** The user's pet, or their own picture, on the Start button. */
  private drawPet(p: Quill, l: Layout, y: number): Box | null {
    const r = l.at.get("start");
    if (!r || (this.hidden && this.shift === HIDE.shift)) return null;
    const lh = this.frameSize[1];
    const k = this.startScale;
    const [w, h] = [r.w * k, ITEM_H * k];
    const [mx, my] = [r.x + r.w / 2, y + 24];
    const b = boxToPhys(this.side, lh, { x0: mx - w / 2, x1: mx + w / 2, y0: my - h / 2, y1: my + h / 2 });
    const [bw, bh] = [b.x1 - b.x0, b.y1 - b.y0];
    const c = p.ctx;
    const clip = new NativePath();
    const s = this.scale;
    clip.roundRect(b.x0 * s, b.y0 * s, bw * s, bh * s, 18 * k * s);
    c.save();
    c.clip(clip);
    if (this.picture?.ok) {
      const { picture, wait } = this.picture.frame(p.now, this.calm);
      const [id = -1, pw = 1, ph = 1] = picture;
      const fit = (this.s["dock.startFit"] === "whole" ? Math.min : Math.max)(bw / pw, bh / ph);
      const [dw, dh] = [pw * fit, ph * fit];
      c.scale(s, s);
      if (id >= 0) c.stamp(id, 0, 0, pw, ph, b.x0 + (bw - dw) / 2, b.y0 + (bh - dh) / 2, dw, dh);
      if (!this.menu) p.again(wait);
    } else {
      const kind = (this.s["pet.main"] ?? "cloudy") as PetKind;
      if (this.pet?.kind !== kind) {
        const engine = new PetEngine();
        this.pet = { engine, play: new PetPlay(engine, `dock${this.n}`, { kind }), kind, seen: -1e9 };
      }
      const pet = this.pet;
      if (p.now - pet.seen > 1000) pet.play.start(p.now);
      pet.seen = p.now;
      const focus = mainPetFocus(this.data.snapshot, kind);
      pet.engine.reducedMotion = this.calm;
      pet.engine.setAgent(focus.status, focus.effort);
      p.again(pet.play.step(p.now, true).gap);
      const size = PET * k;
      pet.play.draw(c as unknown as CanvasRenderingContext2D, size * s, (b.x0 + (bw - size) / 2) * s, (b.y0 + (bh - size) / 2) * s, true);
    }
    c.restore();
    return { x0: mx - w / 2, x1: mx + w / 2, y0: my - h / 2, y1: my + h / 2 };
  }

  private drawTip(p: Quill): Box | null {
    let area: Box | null = null;
    const show = (t: { text: string; extra: string }, x: number, alpha: number, grow: number) => {
      const [tw, ew] = [wide(t.text, 12, 600), wide(t.extra, 12, 600)];
      const [w, h] = [tw + ew + 20, 28];
      const lift = tipLift(this.peak, this.s["dock.bulge"] !== "0" && !this.calm ? BUMP_LIFT : 0);
      const [px, py] = toPhys(this.side, this.frameSize[1], x, this.y0 - lift);
      const [ww, wh] = this.size;
      const keep = (v: number, most: number) => Math.max(4, Math.min(most - 4, v));
      const left = this.side === "left" ? px : this.side === "right" ? px - w : keep(px - w / 2, ww - w);
      const top = this.side === "bottom" ? py - h : keep(py - h / 2, wh - h);
      p.at(left + w / 2, top + h / 2, grow, alpha, () => {
        const { popover, popoverText } = this.inks.now;
        p.ctx.shadow(left + 8, top + 16, w - 16, h - 16, 20, "rgba(0,0,0,0.4)");
        p.box(left, top, w, h, 10, popover);
        // The light along its upper edge.
        p.within(left, top, w, h, 10, () => {
          const edge = new NativePath();
          edge.roundRect(left, top, w, h, 10);
          edge.roundRect(left, top + 1, w, h, 10);
          p.ctx.fillStyle = `rgba(255,255,255,${this.inks.look.highlight.toFixed(3)})`;
          p.ctx.fill(edge, "evenodd");
        });
        p.text(t.text, left + 10, top + 14, 12, 600, popoverText);
        if (t.extra) p.at(left, top, 1, 0.6, () => p.text(t.extra, left + 10 + tw, top + 14, 12, 600, popoverText));
      });
      area = area
        ? { x0: Math.min(area.x0, left - 24), x1: Math.max(area.x1, left + w + 24), y0: Math.min(area.y0, top - 8), y1: Math.max(area.y1, top + h + 30) }
        : { x0: left - 24, x1: left + w + 24, y0: top - 8, y1: top + h + 30 };
    };
    p.ctx.scale(this.scale, this.scale);
    const old = this.oldTip;
    if (old) {
      const k = this.calm ? 1 : (p.now - old.left) / TIP.out;
      if (k >= 1) this.oldTip = null;
      else {
        show(old, old.x, 1 - k, 1);
        p.again(0);
      }
    }
    const x = this.tip && this.tipX(this.tip.zone);
    if (this.tip && x !== null) {
      const k = this.calm ? 1 : sprung(p.now - this.tip.at, 600, 36);
      const done = p.now - this.tip.at > 500;
      show(this.tip, x, done ? 1 : Math.min(1, k), done ? 1 : 0.96 + 0.04 * k);
      if (!done && !this.calm) p.again(0);
    }
    return area;
  }

  // ------------------------------------------------------------------ glass

  private get wantsGlass(): boolean {
    return this.s["dock.theme"] === "glass" && !this.hidden && (this.visible || !this.ready);
  }

  /** Starts and stops looking as it is needed. */
  private watch(): void {
    const g = this.glass;
    if (g.on !== this.wantsGlass || (g.on && g.still !== (this.saver || g.blind))) this.look();
    if (!g.on && g.id >= 0 && this.inks.look.glass === 0) {
      host().drop(g.id);
      g.id = -1;
    }
  }

  /** Looks at what is behind the bar now and then; on battery the wallpaper alone has to do. */
  private readonly look = () => {
    const g = this.glass;
    const l = this.layout;
    if (!l) return;
    clearTimeout(g.timer);
    g.timer = 0;
    const on = this.wantsGlass;
    const still = this.saver || g.blind;
    if (on !== g.on) {
      g.on = on;
      g.still = false;
      if (!on) call("glass", { n: this.n, stop: true });
    }
    if (!on || (still && g.still)) return;
    // Icons that make room widen the bar.
    const wider = this.bar || this.peak === 1 ? 0 : 72;
    const [w, h] = this.frameSize;
    const b = boxToPhys(this.side, h, {
      x0: Math.max(0, l.x0 - AROUND.side - wider),
      x1: Math.min(w, l.x1 + AROUND.side + wider),
      y0: Math.max(0, this.y0 - AROUND.above),
      y1: Math.min(h, this.y0 + BAR_H + AROUND.below),
    });
    g.still = still;
    call("glass", { n: this.n, x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0, scale: this.scale, still });
    if (!still) g.timer = setTimeout(this.look, glassDelay(g.same, this.s["perf.mode"] === "smooth"));
  };

  seen({ state, light, still, x, y, w, h }: { state: "new" | "same" | "none"; light: number; still: boolean; x: number; y: number; w: number; h: number }): void {
    const g = this.glass;
    g.same = state === "new" ? 0 : g.same + 1;
    g.seen = true;
    if (!g.on) return;
    if (state === "none" && !still) {
      // The screen can't be read: the wallpaper stands in.
      g.blind = true;
      return this.look();
    }
    const now = host().now();
    if (state !== "none" && now - g.judged >= 1000) {
      g.judged = now;
      const bright = light > 0.6;
      if (bright !== g.bright) {
        g.bright = bright;
        this.touch();
      }
    }
    if (state !== "new") return void (this.touched ||= !this.ready);
    const id = host().live(`dock-${this.n}`, g.id);
    if (id < 0) return;
    const s = this.scale;
    [g.id, g.at] = [id, [x * s, y * s, w * s, h * s]];
    this.glassNew = this.touched = true;
  }

  // ---------------------------------------------------------------- outside

  /** Tells the core what takes the mouse and where icons and menus are. */
  private report(l: Layout, resizing: boolean): void {
    const lh = this.frameSize[1];
    const box = this.box;
    // A bar that makes room for swollen icons keeps the room it had at rest.
    if (this.swelling !== null && !this.bar && !this.press && this.told.boxes.length > 2) return;
    let boxes: { x: number; y: number; width: number; height: number }[] = [];
    if (this.drag || this.stretch || this.press) boxes = [{ x: 0, y: 0, width: this.size[0], height: this.size[1] }];
    else if (!this.hidden) {
      // Room for swollen icons above, and to the sides where the bar widens with them.
      const aside = this.peak > 1 && !this.bar ? 72 : 2;
      const b = boxToPhys(this.side, lh, { x0: box.x0 - aside, y0: box.y0 - this.rise, x1: box.x1 + aside, y1: box.y1 + 2 });
      boxes = [{ x: b.x0, y: b.y0, width: b.x1 - b.x0, height: b.y1 - b.y0 }];
    }
    const text = JSON.stringify(boxes);
    if (text !== this.told.boxes) call("dock_hitboxes", { n: this.n, boxes: JSON.parse((this.told.boxes = text)) as unknown });
    if (resizing || this.swelling !== null || this.drag) return;
    const [x, y] = toPhys(this.side, lh, box.x0 + 6, box.y0);
    const anchor = `${x},${y}`;
    if (anchor !== this.told.anchor) {
      this.told.anchor = anchor;
      call("dock_anchor", { n: this.n, x, y });
    }
    const rects = [...this.pinned.slots, ...this.running.slots].filter((s) => !s.leaving).map((s) => [s.id, this.iconBox(l.at.get(`app:${s.id}`)!)]);
    const icons = JSON.stringify(rects);
    if (icons === this.told.icons) return;
    this.told.icons = icons;
    // The layout settles in bursts: once at the end is enough.
    clearTimeout(this.iconsTimer);
    this.iconsTimer = setTimeout(() => call("dock_icon_rects", { n: this.n, rects }), 160);
  }
}

/** How far from its middle a bulge changes the bar's look (HALF_W + 66 in liquid.rs). */
const BULGE_REACH = 116;

function sameLayout(a: Layout, b: Layout): boolean {
  if (a.x0 !== b.x0 || a.x1 !== b.x1 || a.at.size !== b.at.size) return false;
  for (const [id, r] of b.at) {
    const o = a.at.get(id);
    if (!o || o.x !== r.x || o.w !== r.w) return false;
  }
  return true;
}
