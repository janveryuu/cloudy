import { BUDGETS, PetEngine, PetPlay, isClassicLook, type PetKind } from "@cloudy/pet-rig";
import { pickActivity, projectName, stepLabel, type Activity } from "../island/activity";
import { PEEK_IDLE, peekStep, type PeekState } from "../island/dragPeek";
import { notchBottom, shoulderRadius } from "../island/notch";
import { inQuietHours } from "../island/popups";
import { CLOSE_DELAY, DRAG_THRESHOLD, FLOAT_TOP, OPEN_DELAY, PAGES, SIZE, SPRING, STRETCH, WINDOW_W, openSize, restSize, type Page, type Size } from "../island/sizes";
import { GLASS, resolveLook, type IslandSkin } from "../island/skins";
import { AGENT_LABEL, type AgentSnapshot, type PetFocus } from "../lib/agents";
import { chooseBudget, glassDelay, type PerfMode } from "../lib/budget";
import type { FocusState } from "../lib/focus";
import type { GameState } from "../lib/gamemode";
import type { MediaState } from "../lib/media";
import type { Snapshot } from "../lib/sensors";
import type { IslandColor, IslandMaterial, Settings } from "../lib/settings";
import { dayPart, describe, temp, unitFor, type Forecast } from "../lib/weather";
import { ask } from "./ask";
import { NativeContext, NativePath, epoch, host } from "./canvas";
import { call, on, type Point } from "./core";
import { clockText } from "./island/clock";
import { News } from "./island/news";
import { Memory, Pen, mixed, type Spot } from "./island/pen";
import { Pictures } from "./island/pictures";
import { Song } from "./island/song";
import { activityView, gameView, panelView, type World } from "./island/views";
import { Spring, eased, type SpringSetup } from "./motion";

/**
 * The resting island without a browser: the same shapes, looks and rules as
 * windows/IslandWindow.tsx. Opening it grows this one at once; the page then
 * takes its place (src-tauri/src/island_panel.rs) until it folds up again.
 */

export const SURFACE = 2;
/** Order on the surface, bottom to top. */
const SHAPE = 0;
const LEAVING = 1;
const COMING = 2;
const DOTS = 3;

type Mode = "notch" | "floating";
type Area = readonly [number, number, number, number];
type Permission = { id: string };
const union = (a: Area | null, b: Area): Area => (a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b);

const FOCUS: FocusState = { mode: "pomodoro", phase: "work", running: false, endsAt: null, remainingMs: 0, completedWork: 0, lengths: { workMin: 25, shortMin: 5, longMin: 15, sessionsBeforeLong: 4 } };
const MEDIA: MediaState = { available: false, title: "", artist: "", album: "", app: "", playing: false, shuffle: null, repeat: null, positionMs: 0, durationMs: 0, sampledAt: 0, artwork: null };
const GAME: GameState = { active: false, manual: false, app: "", pid: 0, since: 0, fps: null };
const AT_REST = { stretch: 0, lean: 0, floating: false, home: false };

/** Ready to swap once the shape is this close to its final size. */
const NEARLY = 1.5;
/** The page never came: fold up again. */
const GIVE_UP = 9000;
/** Fading between two views: the old one leaves, then the new one comes. */
const OUT = 100;
const IN = { delay: 80, length: 200 };

/** One thing the island shows, and what it remembers between frames. */
class View {
  readonly ctx = new NativeContext();
  readonly memory: Memory;
  /** Set when it starts to leave. */
  left: number | null = null;
  due = 0;
  constructor(
    readonly key: string,
    now: number,
    readonly size: Size,
    /** Draws it in a box of this size. */
    public draw: (p: Pen, w: number, h: number) => void,
  ) {
    this.memory = new Memory(now);
  }
}

export class IslandStage {
  private scale = 1;
  private visible = false;
  private machine = { battery: false, cores: 8, memory: 8, reducedMotion: false, dark: true, clock: "h:mm tt", locale: "en-US", usZone: true };
  private settings: Partial<Settings>;
  private snapshot: AgentSnapshot = { sessions: [], focus: [], usage: [] };
  private focus = FOCUS;
  private media = MEDIA;
  private game = GAME;
  private sensors: Snapshot | null = null;
  private forecast: Forecast | null = null;
  private asking: Permission[] = [];
  private lastAsk = "";
  private readonly news: News;
  private readonly song = new Song(() => this.touch());
  private readonly pictures = new Pictures(() => this.touch());
  private note: { popup: number; text: string } | null = null;

  private mode: Mode;
  private hidden = false;
  private dragging = false;
  private pull = AT_REST;
  private page: Page = "clock";
  /** Opening: what for, and whether the page has drawn itself. */
  private panel: { page: Page; ready: boolean; asked: number } | null = null;
  /** The page is the island right now. */
  private away = false;

  private view: View | null = null;
  private old: View | null = null;
  private readonly at = {
    w: new Spring(SIZE.idle.w), h: new Spring(SIZE.idle.h), lean: new Spring(0), top: new Spring(0),
    bottom: new Spring(14), corner: new Spring(0), shoulder: new Spring(10), lift: new Spring(0),
  };
  private readonly shape = new NativeContext();
  private readonly dots = new NativeContext();
  private readonly dotMemory = new Memory(0);
  private drawn: Area | null = null;
  private epoch = -1;
  private touched = true;
  private whole = true;
  private moved = true;
  private due = 0;
  private last = 0;
  private hitbox = "";
  private label = "";
  private hand = false;

  private cursor = { x: -1, y: -1 };
  private press: { x: number; y: number; spot: Spot | null } | null = null;
  private lastClick = { id: "", at: -1e9 };
  private peek: PeekState = PEEK_IDLE;
  private inside = false;
  private openTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private closeTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private endTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private track: string | null = null;
  private phase: string | null = null;
  private watching: ReturnType<typeof setInterval> | 0 = 0;

  private glass = { id: -1, at: [0, 0, 0, 0] as Area, same: 0, timer: 0 as ReturnType<typeof setTimeout> | 0, on: false };
  private pet: { engine: PetEngine; play: PetPlay; look: string; seen: number } | null = null;

  constructor() {
    this.settings = call<Partial<Settings>>("settings_get") ?? {};
    this.snapshot = call<AgentSnapshot>("agents_snapshot") ?? this.snapshot;
    this.machine = { ...this.machine, ...call<Partial<IslandStage["machine"]>>("machine") };
    this.mode = call<Mode>("island_mode") ?? "notch";
    this.news = new News(
      () => this.quiet(),
      () => this.touch(),
    );
    const fetch = <T>(name: string, use: (v: T) => void) =>
      ask<T>(name)
        .then((v) => {
          use(v);
          this.touch();
        })
        .catch(() => undefined);
    void fetch<MediaState>("media_state", (m) => this.play(m));
    void fetch<FocusState>("focus_state", (f) => this.time(f));
    void fetch<GameState>("gamemode_state", (g) => (this.game = g));
    void fetch<Permission[]>("permission_list", (l) => this.permissions(l));
    const weather = () => void fetch<{ forecast: Forecast | null }>("weather_get", (w) => (this.forecast = w.forecast));
    weather();
    setInterval(weather, 5 * 60_000);
    // Quiet hours start and end by the clock.
    setInterval(() => this.news.settle(), 30_000);

    const hear = <T>(event: string, use: (v: T) => void) =>
      on<T>(event, (v) => {
        use(v);
        this.touch();
      });
    hear<{ key: keyof Settings; value: string }>("settings://changed", ({ key, value }) => {
      this.settings = { ...this.settings, [key]: value };
      if (key === "island.lyrics") this.play(this.media);
      this.news.settle();
      this.whole = true;
    });
    hear<Partial<IslandStage["machine"]>>("machine://changed", (m) => {
      this.machine = { ...this.machine, ...m };
      this.whole = true;
    });
    hear<AgentSnapshot>("agent://snapshot", (s) => (this.snapshot = s));
    hear<MediaState>("media://state", (m) => this.play(m));
    hear<FocusState>("focus://state", (f) => this.time(f));
    hear<GameState>("gamemode://state", (g) => {
      this.game = g;
      this.news.settle();
    });
    hear<Snapshot>("sensors://snapshot", (s) => (this.sensors = s));
    on("weather://updated", weather);
    on<Permission[]>("permission://changed", (l) => this.permissions(l));
    hear<{ scale: number; visible: boolean }>("rest:window://state", ({ scale, visible }) => {
      this.scale = scale;
      if (visible && !this.visible) {
        this.last = host().now();
        [this.glass.same, this.hitbox] = [0, ""];
      }
      this.visible = visible;
      this.whole = true;
      if (!visible && !this.away) this.fold();
    });
    on<Parameters<IslandStage["seen"]>[0]>("rest:glass://look", (g) => this.seen(g));
    this.panels();
    this.pointer();
  }

  /** Something changed: look again soon. */
  private touch(): void {
    this.touched = true;
  }

  // ---------------------------------------------------------------- state

  private quiet(): boolean {
    const s = this.settings;
    return s["dock.dnd"] === "1" || this.game.active || inQuietHours(s["quiet.enabled"] === "1", Number(s["quiet.from"]), Number(s["quiet.to"]), new Date().getHours());
  }

  /** A new song while the island rests: a short "now playing" popup. */
  private play(m: MediaState): void {
    if (this.media.artwork && this.media.artwork !== m.artwork) this.forget(this.media.artwork);
    this.media = m;
    this.song.follow(m, this.settings["island.lyrics"] === "1");
    const id = m.available && m.title ? `${m.title}\u0000${m.artist}` : null;
    const was = this.track;
    this.track = id;
    if (!id || was === null || was === id || !m.playing || this.away || this.panel || this.settings["island.trackChange"] === "0") return;
    this.news.show({ kind: "track", title: m.title, artist: m.artist, artwork: m.artwork });
  }

  /** Lets an old cover go, once nothing can still be fading out with it. */
  private forget(art: string): void {
    setTimeout(() => {
      const shown = this.news.popup?.body;
      if (art !== this.media.artwork && !(shown?.kind === "track" && shown.artwork === art)) host().release(art);
    }, 2000);
  }

  /** The end of a focus block or a break. */
  private time(f: FocusState): void {
    this.focus = f;
    const now = f.running ? f.phase : "idle";
    const was = this.phase;
    this.phase = now;
    if (was === "work" && now !== "work") this.news.show({ kind: "focus", phase: "work" });
    else if (was?.endsWith("break") && now !== was) this.news.show({ kind: "focus", phase: "break" });
  }

  /** A permission prompt opens the island and keeps it open until answered. */
  private permissions(list: Permission[]): void {
    this.asking = list;
    const first = list[0];
    if (!first || first.id === this.lastAsk) return;
    this.lastAsk = first.id;
    this.open(this.page, {});
  }

  private activity(): Activity {
    return pickActivity(this.snapshot, this.focus, this.media, this.news.popup);
  }

  /** A medium or large popup is up: pointing at it holds it instead of opening the island. */
  private get reading(): boolean {
    const p = this.activity();
    return !this.panel && p.kind === "popup" && p.popup.size !== "compact";
  }

  // ---------------------------------------------------------------- panel

  private panels(): void {
    on<{ page: Page }>("island://open", ({ page }) => PAGES.includes(page) && this.open(page, {}));
    on("gamemode://hotkey", () => {
      if (this.panel) this.cancel();
      else this.open("game", {});
    });
    on<{ kind: string; paths: string[] }>("island://drop", ({ kind, paths }) => {
      if (kind === "enter") this.open("shelf", { dropping: true, count: paths.length });
      else if (kind === "drop") this.open("shelf", { shelf: paths });
      else if (this.panel) this.leave();
    });
    on("panel://ready", () => {
      if (this.panel) this.panel.ready = true;
      this.touch();
    });
    on("panel://failed", () => {
      this.away = false;
      this.fold();
    });
    on<{ page: string; hidden: boolean; floating: boolean; inside: boolean }>("panel://closed", ({ page, hidden, floating, inside }) => {
      this.away = false;
      this.panel = null;
      if ((PAGES as readonly string[]).includes(page)) this.page = page as Page;
      this.hidden = hidden;
      this.mode = floating ? "floating" : "notch";
      this.stopTimers();
      // Still under the cursor: it opens again only after the cursor left.
      this.inside = inside;
      // The page folded into this very shape: be there already.
      this.view = this.old = null;
      this.settle(true);
      this.whole = true;
      this.touch();
    });
    on<Mode>("island://mode", (m) => {
      this.mode = m;
      this.touch();
    });
  }

  private open(page: Page, more: { shelf?: string[]; dropping?: boolean; count?: number }): void {
    if (this.away || !this.visible) return;
    this.hidden = false;
    this.page = page;
    this.stopTimers();
    const again = this.panel;
    this.panel = { page, ready: false, asked: again?.asked ?? host().now() };
    if (!again) call("hurry", { ms: 700 });
    call("panel_open", { page, shelf: more.shelf ?? [], dropping: !!more.dropping, count: more.count ?? 0, asking: this.asking, floating: this.mode === "floating" });
    this.touch();
  }

  private stopTimers(): void {
    clearTimeout(this.openTimer);
    clearTimeout(this.closeTimer);
    clearTimeout(this.endTimer);
    this.openTimer = this.closeTimer = this.endTimer = 0;
  }

  /** The cursor or a dragged file left before the page came. */
  private leave(): void {
    if (this.closeTimer || this.asking.length) return;
    this.closeTimer = setTimeout(() => {
      this.closeTimer = 0;
      if (!this.asking.length) this.cancel();
    }, CLOSE_DELAY);
  }

  private cancel(): void {
    if (this.panel && !this.away) call("panel_cancel");
    this.fold();
  }

  private fold(): void {
    this.panel = null;
    this.touch();
  }

  private readonly hoverOpen = () => {
    const a = this.activity();
    const body = a.kind === "popup" ? a.popup.body : null;
    if (body?.kind === "download") {
      this.open("shelf", { shelf: [body.path] });
      this.news.dismiss();
    } else this.open(a.kind === "music" || body?.kind === "track" ? "media" : this.page, {});
  };

  // -------------------------------------------------------------- pointer

  private pointer(): void {
    on<Point & { inside: boolean; down?: boolean }>("rest:overlay://cursor", (p) => {
      if (this.away) return;
      this.cursor = p;
      this.point();
      const [next, action] = peekStep(this.peek, p, host().now(), WINDOW_W / 2, this.game.active && !this.game.manual);
      this.peek = next;
      // Something dragged from elsewhere: open the shelf before it even arrives.
      if (action === "open") this.open("shelf", { dropping: true });
      else if (action === "end") {
        clearTimeout(this.endTimer);
        // Let go somewhere else: fold away again (a drop on the island keeps it open).
        this.endTimer = setTimeout(() => !p.inside && this.panel && this.cancel(), 700);
      }
      const was = this.inside;
      this.inside = p.inside;
      if (this.hidden || this.dragging) return;
      if (p.inside) {
        clearTimeout(this.closeTimer);
        this.closeTimer = 0;
        if (this.reading) return this.news.pause(true);
        if (was || this.panel || p.down || (this.game.active && !this.game.manual)) return;
        call("panel_warm");
        clearTimeout(this.openTimer);
        this.openTimer = setTimeout(this.hoverOpen, OPEN_DELAY);
      } else {
        this.news.pause(false);
        clearTimeout(this.openTimer);
        this.openTimer = 0;
        if (this.panel && !this.peek.peeking) this.leave();
      }
    });
    type Press = Point & { inX: number; inY: number };
    on<Press>("rest:pointer://down", (p) => {
      this.cursor = { x: p.inX, y: p.inY };
      this.press = { x: p.x, y: p.y, spot: this.spotAt() };
      this.point();
    });
    on<Press>("rest:pointer://move", (p) => {
      const was = this.press;
      if (!was || this.dragging) return;
      const far = Math.hypot(p.x - was.x, p.y - was.y);
      if (was.spot) {
        if (!was.spot.files || far < 5) return;
        this.press = null;
        call("drag_out", { paths: was.spot.files });
      } else if (far > DRAG_THRESHOLD) {
        this.press = null;
        this.stopTimers();
        if (this.panel) this.cancel();
        this.dragging = true;
        call("island_drag", { mode: this.mode });
      }
      this.touch();
    });
    on<Press>("rest:pointer://up", (p) => {
      const was = this.press;
      this.press = null;
      this.cursor = { x: p.inX, y: p.inY };
      this.touch();
      if (!was) return;
      if (was.spot) {
        if (this.spotAt()?.id === was.spot.id) this.click(was.spot);
      } else if (this.hidden) this.hidden = false;
      else if (this.reading) {
        // A click on a popup, not on one of its buttons, opens the island.
        this.news.pause(false);
        this.hoverOpen();
      }
    });
    on("rest:pointer://menu", () => this.open("settings", {}));
    on<number>("rest:pointer://wheel", (up) => {
      // Flick a popup away upwards.
      if (up > 8 && !this.panel && this.news.popup) this.news.dismiss();
    });
    // The core moves the window; these say how the shape follows.
    on<typeof AT_REST>("island://drag", (d) => {
      this.pull = d;
      this.touch();
    });
    on<Mode>("island://drag-end", (m) => {
      [this.pull, this.dragging, this.mode] = [AT_REST, false, m];
      this.touch();
    });
  }

  private click(s: Spot): void {
    const now = host().now();
    const twice = this.lastClick.id === s.id && now - this.lastClick.at < 500;
    this.lastClick = { id: s.id, at: twice ? -1e9 : now };
    if (twice) s.twice?.();
    else s.click?.();
  }

  private spotAt(): Spot | null {
    const v = this.view;
    if (!v) return null;
    const { x, y } = this.corner(v);
    const [cx, cy] = [this.cursor.x - x, this.cursor.y - y];
    return v.memory.spots.find((s) => cx >= s.x && cx <= s.x + s.w && cy >= s.y && cy <= s.y + s.h) ?? null;
  }

  private under: string | null = null;
  /** Lights up what the cursor is on. */
  private point(): void {
    const spot = this.spotAt();
    const id = spot?.id ?? null;
    if (id !== this.under || this.press?.spot) this.touch();
    this.under = id;
    const hand = !!spot || this.hidden;
    if (hand !== this.hand) call("cursor_hand", { on: (this.hand = hand) });
  }

  // ---------------------------------------------------------------- frames

  private get saver(): boolean {
    const m = this.machine;
    return chooseBudget((this.settings["perf.mode"] ?? "auto") as PerfMode, m.battery, m.cores, m.memory) === BUDGETS.saver;
  }

  private dressed = "";
  private skin: { skin: IslandSkin; material: IslandMaterial } = resolveLook("onyx", "satin", true, "");
  private dress(): void {
    const s = this.settings;
    const key = [s["island.color"], s["island.material"], this.machine.dark, s["dock.theme"]].join();
    if (key === this.dressed) return;
    this.dressed = key;
    this.skin = resolveLook((s["island.color"] ?? "onyx") as IslandColor, (s["island.material"] ?? "satin") as IslandMaterial, this.machine.dark, s["dock.theme"] ?? "");
    this.whole = true;
  }

  private hud(a: Activity): boolean {
    return this.game.active && !(a.kind === "popup" && a.popup.priority === 2);
  }

  /** Sends the shape towards where it belongs. `now`: it is there already. */
  private settle(now = false): void {
    const a = this.activity();
    const open = !!this.panel;
    const lyrics = a.kind === "music" && this.song.synced;
    const base = this.hidden ? SIZE.bump : this.panel ? openSize(this.panel.page, this.media.available && !!this.media.title, !!this.asking.length) : restSize(a, this.hud(a), lyrics);
    // While the notch is pulled by hand it thins and lengthens like taffy.
    const stretch = !this.hidden && this.mode === "notch" ? this.pull.stretch : 0;
    const size = { w: base.w - stretch * 0.4, h: base.h + stretch };
    const notch = this.notch;
    const popup = a.kind === "popup" && !this.hud(a) ? a.popup.size : "compact";
    const round = this.hidden ? 6 : open || popup === "medium" ? 28 : popup === "large" ? 30 : size.h / 2;
    const to: Record<keyof IslandStage["at"], number> = {
      w: size.w,
      h: size.h,
      lean: stretch ? this.pull.lean : 0,
      top: notch ? 0 : FLOAT_TOP,
      bottom: notch ? notchBottom(size.h, open, this.hidden) : round,
      corner: notch ? 0 : round,
      shoulder: notch ? shoulderRadius(size.h, open, this.hidden) : 0,
      lift: this.hidden ? -1 : notch && !open ? 0 : 1,
    };
    for (const k of Object.keys(to) as (keyof typeof to)[]) {
      const s = this.at[k];
      s.to = to[k];
      if (s.still || !(now || this.machine.reducedMotion)) continue;
      s.snap();
      this.moved = true;
    }
    this.show(a, base, now);
    if (!this.glass.timer || !this.glass.on) this.look();
  }

  private get notch(): boolean {
    return this.dragging ? this.pull.home || (this.mode === "notch" && !this.pull.floating) : this.mode === "notch";
  }

  /** Swaps the view when there is something else to say. */
  private show(a: Activity, size: Size, now: boolean): void {
    const hud = this.hud(a);
    const { panel, game } = this;
    const asking = !!this.asking.length;
    const key = this.hidden ? "hidden" : panel ? "panel" : hud ? "hud" : a.kind === "popup" ? `popup-${a.popup.id}` : `pill-${a.kind}`;
    const draw = (p: Pen, w: number, h: number) => {
      if (this.hidden) return;
      if (panel) panelView(p, w, h, panel.page, asking);
      else if (hud) gameView(p, w, h, this.world(p, a), game);
      else activityView(p, w, h, this.world(p, a), a);
    };
    if (this.view?.key === key) {
      this.view.draw = draw;
      Object.assign(this.view.size, size);
      return;
    }
    const at = host().now();
    if (this.view) {
      this.old = this.view;
      this.old.left = at;
    }
    // The first view, or one the page handed over, doesn't make an entrance.
    this.view = new View(key, now || !this.view ? at - 60_000 : at, { ...size }, draw);
    this.under = null;
    this.watch(hud && this.visible);
    this.name(hud ? "Game mode" : this.words(a));
  }

  private world(p: Pen, a: Activity): World {
    const { news, settings: s, machine: m, forecast: f } = this;
    let lyric: string | null = null;
    if (a.kind === "music" && this.song.synced) {
      const { text, next } = this.song.line(a.media);
      lyric = text;
      p.again(next);
    }
    return {
      clock: m.clock,
      face: s["island.pet"] === "1" ? this.face : null,
      weather: f && { sky: describe(f.current.code).sky, night: dayPart(f) === "night", temp: `${temp(f.current.temp, unitFor(s["weather.units"], m.locale, m.usZone ? "US/Local" : ""))}°` },
      lyric,
      popup: { until: news.until, left: news.left, note: this.note && this.note.popup === news.popup?.id ? this.note.text : null },
      sensors: this.sensors,
      act: this.act,
    };
  }

  private readonly act: World["act"] = {
    icon: (key) => this.pictures.icon(key),
    thumbnail: (path, size) => this.pictures.thumbnail(path, size),
    dismiss: () => this.news.dismiss(),
    shelf: (paths) => this.open("shelf", { shelf: paths }),
    run: (name, args, then) => {
      const popup = this.news.popup?.id ?? -1;
      const say = (text: string) => {
        this.note = { popup, text };
        this.touch();
      };
      ask(name, args)
        .then(() => {
          if (then === "dismiss") {
            if (this.news.popup?.id === popup) this.news.dismiss();
          } else if (then) say(then.note);
        })
        .catch((e: Error) => {
          host().log(`${name}: ${e.message}`);
          say("That didn't work. Please try again.");
        });
    },
  };

  /** The user's pet, reacting to one agent, peeking out of the island. */
  private readonly face: NonNullable<World["face"]> = (p, focus: PetFocus, x, y, size) => {
    const kind = (this.settings["pet.main"] ?? "cloudy") as PetKind;
    const saved = this.settings["pet.classic"] ?? "";
    const classic = isClassicLook(saved) ? saved : "vanilla";
    const look = `${kind}:${classic}`;
    if (this.pet?.look !== look) {
      const engine = new PetEngine();
      this.pet = { engine, play: new PetPlay(engine, "peek", { kind, classic }), look, seen: -1e9 };
    }
    const { engine, play } = this.pet;
    if (p.now - this.pet.seen > 1000) play.start(p.now);
    this.pet.seen = p.now;
    engine.reducedMotion = this.machine.reducedMotion;
    engine.setAgent(focus.status, focus.effort);
    p.again(play.step(p.now, true).gap);
    play.draw(p.ctx as unknown as CanvasRenderingContext2D, size * p.scale, (p.x + x) * p.scale, (p.y + y) * p.scale, true);
  };

  /** Reads the sensors only while the game bar shows them. */
  private watch(on: boolean): void {
    if (on === !!this.watching) return;
    const tell = (on: boolean) =>
      void ask<Snapshot | null>("sensors_watch", { id: "island-hud", on })
        .then((s) => {
          this.sensors ??= s;
          this.touch();
        })
        .catch(() => undefined);
    clearInterval(this.watching);
    this.watching = on ? setInterval(() => tell(true), 3000) : 0;
    if (!on) this.sensors = null;
    tell(on);
  }

  /** Left and top corner of a view's box. */
  private corner(v: View): Point {
    const { h, lean, top } = this.at;
    const x = (WINDOW_W - v.size.w) / 2 + lean.x;
    return { x, y: v.key === "panel" ? top.x : top.x + (h.x - v.size.h) / 2 };
  }

  /** Draws whatever is due. Milliseconds until the next frame, or -1 to sleep. */
  frame(now: number): number {
    if (!this.visible) return -1;
    if (!this.touched && now < this.due - 1 && this.epoch === epoch) return this.due - now;
    const passed = Math.max(0, now - this.last) / 1000;
    this.last = now;
    if (this.epoch !== epoch) this.whole = true;
    this.epoch = epoch;
    this.dress();
    const first = !this.view;
    if (this.touched) this.settle(first);
    const fresh = this.touched || this.whole;
    this.touched = false;

    const all = Object.values(this.at);
    let moving = all.some((s) => !s.still);
    if (moving) {
      const setup: SpringSetup = this.dragging && !this.pull.floating ? STRETCH : SPRING;
      // After a rest the first step is one frame long, not the whole rest.
      all.forEach((s) => s.step(Math.min(passed, 0.034), setup));
      moving = all.some((s) => !s.still);
      this.moved = true;
    }
    this.takeOver(now);

    let dirty: Area | null = null;
    if (this.moved || this.whole) {
      const area = this.drawShape();
      dirty = union(this.drawn, area);
      this.drawn = area;
      this.report();
    }
    let wait = moving ? 0 : Infinity;
    const stir = fresh || this.moved || this.whole;
    if (this.old) {
      const gone = this.machine.reducedMotion ? 1 : (now - (this.old.left ?? 0)) / OUT;
      if (gone < 1) {
        dirty = union(dirty, this.drawView(this.old, LEAVING, 1 - gone, now));
        wait = 0;
      } else {
        this.old.ctx.begin();
        this.old.ctx.commit(SURFACE, LEAVING, [0, 0, 0, 0], 0);
        dirty = union(dirty, this.inner());
        this.old = null;
      }
    }
    const v = this.view!;
    const come = this.machine.reducedMotion ? 1 : eased(now - v.memory.born - IN.delay, IN.length);
    if (stir || come < 1 || now >= v.due - 1) {
      dirty = union(dirty, this.drawView(v, COMING, come, now));
      if (come < 1) wait = 0;
    }
    wait = Math.min(wait, v.due - now);
    const dots = this.drawDots(now, stir);
    dirty = dots.area ? union(dirty, dots.area) : dirty;
    wait = Math.min(wait, dots.wait);

    if (this.whole) dirty = [0, 0, WINDOW_W * this.scale, 520 * this.scale];
    if (dirty) host().present(SURFACE, ...dirty);
    this.whole = this.moved = false;
    // Moving things take turns with the clock: a frame is at least this long.
    wait = Math.max(wait, this.saver ? 16 : 8);
    this.due = now + Math.min(wait, 60_000);
    return Math.max(0, this.due - host().now());
  }

  /** The page and the shape are both ready: swap them. Or the page never came. */
  private takeOver(now: number): void {
    const p = this.panel;
    if (!p || this.away) return;
    if (p.ready && Math.abs(this.at.w.x - this.at.w.to) < NEARLY && Math.abs(this.at.h.x - this.at.h.to) < NEARLY) {
      Object.values(this.at).forEach((s) => s.snap());
      this.moved = this.away = true;
      this.stopTimers();
      call("panel_swap");
    } else if (now - p.asked > GIVE_UP) this.cancel();
  }

  // --------------------------------------------------------------- drawing

  /** Pixels the inside of the shape covers. */
  private inner(): Area {
    const { w, h, lean, top } = this.at;
    const [x, s] = [(WINDOW_W - w.x) / 2 + lean.x, this.scale];
    return [Math.floor(x * s), Math.floor(top.x * s), Math.ceil((x + w.x) * s), Math.ceil((top.x + h.x) * s)];
  }

  private drawView(v: View, slot: number, alpha: number, now: number): Area {
    const { x, y } = this.corner(v);
    const pen = new Pen(v.ctx, this.scale, this.skin.skin, now, v.memory, v === this.view ? this.under : null, !!this.press?.spot && this.press.spot.id === this.under, x, y);
    pen.calm = this.machine.reducedMotion;
    v.memory.begin(now);
    v.ctx.begin();
    v.ctx.scale(this.scale, this.scale);
    v.ctx.translate(x, y);
    v.draw(pen, v.size.w, v.key === "panel" ? this.at.h.x : v.size.h);
    v.due = now + pen.wait;
    const at = this.inner();
    v.ctx.commit(SURFACE, slot, [at[0], at[1], at[2] - at[0], at[3] - at[1]], alpha);
    return at;
  }

  private outline(): NativePath {
    const { at } = this;
    const [w, h, y, s] = [at.w.x, at.h.x, at.top.x, Math.max(0, at.shoulder.x)];
    const x = (WINDOW_W - w) / 2 + at.lean.x;
    const b = Math.max(0, Math.min(at.bottom.x, w / 2, h));
    const t = Math.max(0, Math.min(at.corner.x, w / 2, h - b));
    const p = new NativePath();
    const { PI } = Math;
    p.moveTo(x + t, y);
    p.lineTo(x + w - t, y);
    if (t > 0) p.arc(x + w - t, y + t, t, -PI / 2, 0);
    p.lineTo(x + w, y + h - b);
    p.arc(x + w - b, y + h - b, b, 0, PI / 2);
    p.lineTo(x + b, y + h);
    p.arc(x + b, y + h - b, b, PI / 2, PI);
    p.lineTo(x, y + t);
    if (t > 0) p.arc(x + t, y + t, t, PI, PI * 1.5);
    p.closePath();
    if (s > 0.3) {
      // The two hollows where the notch flows out of the top edge. They reach
      // a little into the shape, so no seam shows.
      p.moveTo(x - s, y);
      p.lineTo(x + 1, y);
      p.lineTo(x + 1, y + s);
      p.lineTo(x, y + s);
      p.arc(x - s, y + s, s, 0, -PI / 2);
      p.closePath();
      p.moveTo(x + w - 1, y);
      p.lineTo(x + w + s, y);
      p.arc(x + w + s, y + s, s, -PI / 2, -PI);
      p.lineTo(x + w - 1, y + s);
      p.closePath();
    }
    return p;
  }

  private drawShape(): Area {
    const { at, shape: c, scale } = this;
    const { skin, material } = this.skin;
    const [w, h, y] = [at.w.x, at.h.x, at.top.x];
    const x = (WINDOW_W - w) / 2 + at.lean.x;
    c.begin();
    c.scale(scale, scale);
    // From nothing (hidden, -1) through the notch's thin one (0) to a raised one (1).
    const [near, far] = [Math.max(0, 1 - Math.abs(at.lift.x)), Math.max(0, Math.min(1, at.lift.x))];
    if (near > 0.01) c.shadow(x + 8, y + 14, w - 16, Math.max(1, h - 16), 14, mixed("#000000", +(0.5 * near).toFixed(3)));
    if (far > 0.01) c.shadow(x + 14, y + 32, w - 28, Math.max(1, h - 28), 40, mixed("#000000", +(0.55 * far).toFixed(3)));
    const path = this.outline();
    const glass = material === "glass";
    if (glass) {
      const [gx, gy, gw, gh] = this.glass.at;
      if (this.glass.id >= 0) {
        c.save();
        c.clip(path);
        const px = (v: number) => Math.max(1, Math.floor(Math.round(v * scale) / 4));
        c.stamp(this.glass.id, 0, 0, px(gw), px(gh), gx, gy, gw, gh);
        c.restore();
      }
      c.fillStyle = mixed(skin.dark ? "#000000" : "#ffffff", GLASS.veil);
      c.fill(path);
    }
    c.fillStyle = glass ? mixed(skin.base, GLASS.tint) : skin.base;
    c.fill(path);
    if (material !== "matte") {
      const [a, reach] = glass ? [skin.dark ? 0.1 : 0.35, 0.45] : [skin.dark ? 0.08 : 0.5, 0.55];
      const sheen = c.createLinearGradient(0, y, 0, y + h * reach);
      sheen.addColorStop(0, `rgba(255,255,255,${a})`);
      sheen.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = sheen;
      c.fill(path);
      const ring = `rgba(255,255,255,${skin.dark ? 0.1 : 0.55})`;
      if (this.notch) {
        // Only the bottom edge catches light.
        const b = Math.max(0, Math.min(at.bottom.x, w / 2, h / 2));
        const edge = new NativePath();
        for (const up of [0, 1]) {
          edge.moveTo(x, y - up);
          edge.lineTo(x + w, y - up);
          edge.lineTo(x + w, y + h - b - up);
          edge.arc(x + w - b, y + h - b - up, b, 0, Math.PI / 2);
          edge.lineTo(x + b, y + h - up);
          edge.arc(x + b, y + h - b - up, b, Math.PI / 2, Math.PI);
          edge.closePath();
        }
        c.save();
        c.beginPath();
        c.rect(x, y + 1, w, h);
        c.clip();
        c.fillStyle = ring;
        c.fill(edge, "evenodd");
        c.restore();
      } else {
        c.strokeStyle = ring;
        c.lineWidth = 1;
        c.beginPath();
        c.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, Math.max(0, at.bottom.x - 0.5));
        c.stroke();
      }
    }
    // Room for the largest shadow: a blur reaches as far as its size.
    const area: Area = [Math.max(0, Math.floor((x - 28) * scale)), 0, Math.min(WINDOW_W * scale, Math.ceil((x + w + 28) * scale)), Math.ceil((y + h + 48) * scale)];
    c.commit(SURFACE, SHAPE, [area[0], area[1], area[2] - area[0], area[3] - area[1]], 1);
    return area;
  }

  private dotsAt: Area | null = null;
  /** Orange: a microphone is on; green: a camera. Just outside the right edge. */
  private drawDots(now: number, stir: boolean): { area: Area | null; wait: number } {
    const p = this.news.privacy;
    const on = !this.hidden && !this.away;
    const which = [
      { color: "#30d158", id: "camera", here: on && !!p?.camera.length },
      { color: "#ff9f0a", id: "mic", here: on && !!p?.mic.length },
    ];
    const was = this.dotsAt;
    if (!stir && !was) return { area: null, wait: Infinity };
    if (!was && !which.some((d) => d.here)) return { area: null, wait: Infinity };
    const { at, scale } = this;
    const pen = new Pen(this.dots, scale, this.skin.skin, now, this.dotMemory, null, false, 0, 0);
    pen.calm = this.machine.reducedMotion;
    this.dotMemory.begin(now);
    const left = (WINDOW_W + at.w.x) / 2 + at.lean.x + 9;
    const y = at.top.x + Math.min(at.h.x, 34) / 2;
    this.dots.begin();
    this.dots.scale(scale, scale);
    let [x, some] = [left, false];
    for (const d of which) {
      const k = pen.follow(d.id, d.here ? 1 : 0, { stiffness: 500, damping: 24, mass: 1 }, 0);
      if (k <= 0.01 && !d.here) continue;
      some = true;
      pen.at(x, y, k, Math.min(1, k), () => {
        this.dots.shadow(x - 3, y - 3, 6, 6, 6, d.color);
        pen.dot(x, y, 3, d.color);
      });
      x += 10;
    }
    const area: Area = [Math.floor((left - 12) * scale), Math.floor(Math.max(0, y - 12) * scale), Math.ceil((left + 24) * scale), Math.ceil((y + 12) * scale)];
    this.dots.commit(SURFACE, DOTS, [area[0], area[1], area[2] - area[0], area[3] - area[1]], some ? 1 : 0);
    this.dotsAt = some ? area : null;
    return { area: union(was, area), wait: some && !which.some((d) => d.here) ? Math.min(pen.wait, 16) : pen.wait };
  }

  // ----------------------------------------------------------------- glass

  /** Looks at what is behind the island now and then, while it is made of glass. */
  private readonly look = () => {
    const g = this.glass;
    clearTimeout(g.timer);
    g.timer = 0;
    const on = this.visible && !this.hidden && this.skin.material === "glass" && !this.saver;
    if (on !== g.on) {
      g.on = on;
      if (!on) call("glass", { stop: true });
    }
    if (!on) return;
    const { at } = this;
    const [w, h] = [Math.min(WINDOW_W, Math.max(at.w.x, at.w.to) + 40), Math.max(at.h.x, at.h.to) + 8];
    call("glass", { x: (WINDOW_W - w) / 2, y: Math.max(0, at.top.x), w, h, scale: this.scale });
    g.timer = setTimeout(this.look, glassDelay(g.same, this.settings["perf.mode"] === "smooth"));
  };

  private seen({ state, x, y, w, h }: { state: "new" | "same" | "none"; x: number; y: number; w: number; h: number }): void {
    const g = this.glass;
    g.same = state === "new" ? 0 : g.same + 1;
    if (!g.on || state !== "new") return;
    const id = host().live("island-rest", g.id);
    if (id < 0) return;
    [g.id, g.at] = [id, [x, y, w, h]];
    this.moved = true;
    this.touch();
  }

  // --------------------------------------------------------------- outside

  /** Tells the core which part takes the mouse. */
  private report(): void {
    const { w, h, lean, top } = this.at;
    const pad = this.hidden ? 6 : 2;
    const round = (v: number) => Math.round(v * 2) / 2;
    const [x, y] = [(WINDOW_W - w.x) / 2 + lean.x - pad, Math.max(0, top.x - pad)];
    const box = { x: round(x), y: round(y), width: round(w.x + pad * 2), height: round(h.x + pad * 2) };
    const key = JSON.stringify(box);
    if (key !== this.hitbox) call("island_shape", [JSON.parse((this.hitbox = key))]);
  }

  /** What a screen reader says. */
  private name(label: string): void {
    const p = this.news.privacy;
    const using = [
      ...(p?.camera.length ? [`${p.camera.join(", ")} using your camera`] : []),
      ...(p?.mic.length ? [`${p.mic.join(", ")} using your microphone`] : []),
    ];
    const all = ["Cloudy island", label, ...using].filter(Boolean).join(". ");
    if (all !== this.label) call("island_label", { label: (this.label = all) });
  }

  private words(a: Activity): string {
    switch (a.kind) {
      case "needs-you":
        return `${AGENT_LABEL[a.focus.agent]} needs you`;
      case "focus":
        return a.state.phase === "work" ? "Focus" : "Break";
      case "working":
        return `${projectName(a.focus)}: ${stepLabel(a.session?.lastTool)}`;
      case "done":
        return `${projectName(a.focus)} is done`;
      case "music":
        return [a.media.title, a.media.artist].filter(Boolean).join(", ");
      case "popup": {
        const b = a.popup.body;
        if (b.kind === "hud") return b.hud.kind === "volume" && b.hud.muted ? "Muted" : `${b.hud.kind === "volume" ? "Volume" : "Brightness"} ${Math.round(b.hud.value * 100)}`;
        if (b.kind === "toast" || b.kind === "track") return b.title;
        if (b.kind === "download") return `${b.name} downloaded`;
        if (b.kind === "screenshot") return "Screenshot saved";
        if (b.kind === "device") return `${b.device.name} ${b.connected ? "connected" : "disconnected"}`;
        if (b.kind === "wifi") return b.ssid ? `Connected to ${b.ssid}` : "Wi-Fi disconnected";
        if (b.kind === "privacy") return "";
        if (b.kind === "power") return b.low ? `Battery low, ${b.power.percent ?? 0}%` : b.power.plugged ? "Charging" : "On battery";
        if (b.kind === "focus") return b.phase === "work" ? "Focus done" : "Break's over";
        return `${b.count} things while you were busy`;
      }
      default:
        return `All quiet. ${clockText(this.machine.clock, new Date())}`;
    }
  }
}
