import { BUDGETS, PetEngine, PetPlay, petBox, setFrameBudget, type PetKind } from "@cloudy/pet-rig";
import type { AgentSnapshot, PetFocus } from "../lib/agents";
import { chooseBudget, type PerfMode } from "../lib/budget";
import { PET_BOX, bodyOf, rosterOf } from "../lib/petRoster";
import type { Settings } from "../lib/settings";
import { NativeContext, epoch, host } from "./canvas";
import { call, on, type Point } from "./core";

/**
 * The pet's window without a browser: the same scenes and rules as
 * windows/PetWindow.tsx. Cards and reminder bubbles are a page that opens on
 * demand over this window (windows/PetCards.tsx).
 */

/** Layout in window units (660 x 250), as the page lays it out. */
const MAIN = { x: 220, width: 220, bottom: 246 };
const SMALL = { right: 216, width: 120, bottom: 222, gap: 4 };
const DRAG_THRESHOLD = 4;
const HOVER_OPEN_MS = 260;
const HOVER_CLOSE_MS = 420;
/** How long a small pet takes to pop in or out. */
const ENTER_MS = 260;

const DEFAULT_NAMES: Record<PetKind, string> = { cloudy: "Cloudy", puff: "Puff", nova: "Nova", mochi: "Mochi" };

type Area = readonly [number, number, number, number];
type ReminderKind = "water" | "stretch" | "eyes" | "posture";

/** One pet on the window's surface. */
class Actor {
  readonly engine = new PetEngine();
  readonly play: PetPlay;
  private readonly ctx = new NativeContext();
  private epoch = -1;
  private drawn: Area | null = null;
  input = false;
  /** Milliseconds between its frames, from the last one. */
  gap = 0;
  /** 0 gone .. 1 fully here, and where it is heading. */
  here = 1;
  going = 1;
  /** Corner of its box and its width, window units. */
  at = { x: 0, y: 0, width: 0 };

  constructor(
    readonly kind: PetKind,
    readonly slot: number,
    classic: string,
    equipped: readonly string[],
  ) {
    this.play = new PetPlay(this.engine, `n${slot}`, { kind, classic, equipped });
    this.engine.onInput(() => (this.input = true));
  }

  /** The names in its picture went stale: it must be drawn again. */
  get stale(): boolean {
    return this.epoch !== epoch;
  }

  /** Draws into its layer. Returns the pixels to refresh. */
  draw(scale: number): Area {
    const { pad, height } = petBox(this.at.width);
    const rise = (1 - this.here) * 10;
    const [l, t] = [Math.floor((this.at.x - pad.x) * scale), Math.floor((this.at.y - pad.top + rise) * scale)];
    const [w, h] = [Math.ceil((this.at.width + pad.x * 2) * scale) + 1, Math.ceil((height + pad.top + pad.bottom) * scale) + 1];
    this.ctx.begin();
    this.play.draw(this.ctx as unknown as CanvasRenderingContext2D, this.at.width * scale, this.at.x * scale, (this.at.y + rise) * scale);
    this.epoch = epoch;
    this.ctx.commit(SURFACE, this.slot, [l, t, w, h], this.here);
    const was = this.drawn;
    this.drawn = [l, t, l + w, t + h];
    return was ? union(was, this.drawn) : this.drawn;
  }

  /** Empties its layer. Returns the pixels to refresh. */
  clear(): Area | null {
    this.ctx.begin();
    this.ctx.commit(SURFACE, this.slot, [0, 0, 0, 0], 0);
    const was = this.drawn;
    this.drawn = null;
    this.epoch = -1;
    return was;
  }
}

const union = (a: Area, b: Area): Area => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

export const SURFACE = 1;

export class PetStage {
  private scale = 1;
  private visible = false;
  private settings: Partial<Settings> = {};
  private snapshot: AgentSnapshot = { sessions: [], focus: [], usage: [] };
  private equipped: string[] = [];
  private machine = { battery: false, cores: 8, memory: 8, reducedMotion: false };
  private main: Actor | null = null;
  private small: Actor[] = [];
  private last = 0;
  private status = "idle";
  private saver: boolean | null = null;
  private label = "";
  private played = new Map<string, number>();
  private refresh = true;

  private press: { x: number; y: number; dragging: boolean } | null = null;
  private cards = false;
  private reminder: ReminderKind | null = null;
  private openTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private closeTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private lastX: number | null = null;
  private pats = 0;
  private patSent = 0;

  constructor() {
    this.settings = call<Partial<Settings>>("settings_get") ?? {};
    this.equipped = call<{ equipped: string[] }>("shop_state")?.equipped ?? [];
    this.snapshot = call<AgentSnapshot>("agents_snapshot") ?? this.snapshot;
    this.machine = call<PetStage["machine"]>("machine") ?? this.machine;
    this.cast();

    on<{ key: keyof Settings; value: string }>("settings://changed", ({ key, value }) => {
      this.settings = { ...this.settings, [key]: value };
      if (key.startsWith("pet.") || key === "perf.mode") this.cast();
    });
    on<{ equipped: string[] }>("shop://state", ({ equipped }) => {
      this.equipped = equipped;
      this.cast();
    });
    on<AgentSnapshot>("agent://snapshot", (s) => {
      this.snapshot = s;
      this.cast();
    });
    on<PetStage["machine"]>("machine://changed", (m) => {
      this.machine = m;
      this.cast();
    });
    on<{ scale: number; visible: boolean }>("window://state", ({ scale, visible }) => {
      if (scale !== this.scale || (visible && !this.visible)) this.refresh = true;
      if (visible && !this.visible) this.actors().forEach((a) => a.play.start(performance.now()));
      this.scale = scale;
      this.visible = visible;
      if (!visible) this.setCards(false);
    });
    on("game://levelup", () => {
      this.sound("levelup");
      this.main?.engine.perform("cheer");
    });
    on<ReminderKind>("reminder://due", (kind) => {
      this.cards = false;
      this.reminder = kind;
      this.page();
    });
    on<ReminderKind>("reminder://expired", () => {
      this.reminder = null;
      this.page();
    });
    on<{ kind: ReminderKind; action: "done" | "snooze" }>("petcards://answer", ({ kind, action }) => {
      this.reminder = null;
      this.page();
      if (action !== "done") return;
      this.main?.engine.perform(kind === "water" ? "drink" : "stretch", 5);
      this.sound(kind === "water" ? "gulp" : "pop");
    });
    on<{ keys: number; scroll: number }>("input://activity", ({ keys, scroll }) => {
      const e = this.main?.engine;
      if (!e || !this.visible) return;
      for (let i = 0; i < Math.min(keys, 8); i++) e.key();
      if (scroll !== 0) e.scroll(scroll);
    });
    on<Point & { inside: boolean }>("overlay://cursor", (p) => this.cursor(p));
    this.pointer();
  }

  private actors(): Actor[] {
    return this.main ? [...this.small, this.main] : this.small;
  }

  // ----------------------------------------------------------------- cast

  /** Brings the pets in line with settings, items and agents. */
  private cast(): void {
    const mode = (this.settings["perf.mode"] ?? "auto") as PerfMode;
    const budget = chooseBudget(mode, this.machine.battery, this.machine.cores, this.machine.memory);
    setFrameBudget(budget);
    const saver = budget === BUDGETS.saver;
    if (saver !== this.saver) call("power_saver_changed", { active: (this.saver = saver) });

    const kind = (this.settings["pet.main"] ?? "cloudy") as PetKind;
    const classic = this.settings["pet.classic"] ?? "vanilla";
    const { focus, companions } = rosterOf(this.snapshot, kind);
    if (!this.main) {
      this.main = new Actor(kind, 2, classic, this.equipped);
      this.main.at = { x: MAIN.x, y: MAIN.bottom - petBox(MAIN.width).height, width: MAIN.width };
    }
    const looks = this.main.play.scene;
    if (looks.kind !== kind || looks.classic !== classic || !this.body) {
      const b = bodyOf(kind, classic);
      const u = MAIN.width / PET_BOX.w;
      this.body = { x: this.main.at.x + (b.x0 - PET_BOX.x) * u, y: this.main.at.y + (b.y0 - PET_BOX.y) * u, width: (b.x1 - b.x0) * u, height: (b.y1 - b.y0) * u };
      call("set_hitboxes", [this.body]);
    }
    this.main.play.scene = { kind, classic, equipped: this.equipped };
    this.main.input = true;
    this.act(this.main, focus);

    // Chime when the agent finishes, soft bell when it needs you.
    if (focus.status !== this.status) {
      if (focus.status === "done") this.sound("done");
      if (focus.status === "needs-you") this.sound("bell");
      this.status = focus.status;
    }

    for (const c of companions) {
      let a = this.small.find((s) => s.kind === c.kind);
      if (!a) {
        const slot = [0, 1].find((n) => !this.small.some((s) => s.slot === n));
        if (slot === undefined) continue;
        a = new Actor(c.kind, slot, "vanilla", []);
        a.here = 0;
        this.small.push(a);
      }
      this.act(a, c.focus);
    }
    this.seat(companions.map((c) => c.kind));
  }
  private body: { x: number; y: number; width: number; height: number } | null = null;

  private act(a: Actor, f: PetFocus): void {
    a.engine.setAgent(f.status, f.effort);
    a.engine.reducedMotion = this.machine.reducedMotion;
  }

  /** Small pets stand in a row left of the main one; cards and bubbles take their place. */
  private seat(wanted: PetKind[]): void {
    const free = !this.cards && !this.reminder;
    const { height } = petBox(SMALL.width);
    for (const a of this.small) {
      const i = wanted.indexOf(a.kind);
      a.going = i >= 0 && free ? 1 : 0;
      if (i < 0) continue;
      const x = SMALL.right - (wanted.length - i) * SMALL.width - (wanted.length - 1 - i) * SMALL.gap;
      if (a.at.x !== x) a.input = true;
      a.at = { x, y: SMALL.bottom - height, width: SMALL.width };
    }
  }
  private reseat(): void {
    this.seat(rosterOf(this.snapshot, (this.settings["pet.main"] ?? "cloudy") as PetKind).companions.map((c) => c.kind));
  }

  // --------------------------------------------------------------- frames

  /** Draws whatever is due. Milliseconds until the next frame, or -1 to sleep. */
  frame(now: number): number {
    if (!this.visible) return -1;
    const passed = Math.min(100, now - this.last);
    this.last = now;
    let dirty: Area | null = null;
    let wait = 1000;
    for (const a of this.actors()) {
      const moving = a.here !== a.going;
      if (moving) {
        const step = passed / ENTER_MS;
        a.here = a.going > a.here ? Math.min(1, a.here + step) : Math.max(0, a.here - step);
        if (a.here === 0) {
          const was = a.clear();
          if (was) dirty = dirty ? union(dirty, was) : was;
          continue;
        }
      }
      if (a.here === 0) continue;
      // Nothing to do yet: leave the simulation where it is. Pets that are nearly
      // due go along with one that is, so their shared window updates once.
      const left = a.play.drawnAt + a.gap - now;
      if (left > (dirty ? a.gap / 2 : 1.5) && !a.input && !moving && !this.refresh && !a.stale) {
        wait = Math.min(wait, left);
        continue;
      }
      const { gap } = a.play.step(now, true);
      a.gap = gap;
      a.input = false;
      const area = a.draw(this.scale);
      dirty = dirty ? union(dirty, area) : area;
      wait = Math.min(wait, moving ? 16 : gap);
    }
    // A small pet that left for good.
    const wanted = rosterOf(this.snapshot, (this.settings["pet.main"] ?? "cloudy") as PetKind).companions;
    this.small = this.small.filter((a) => a.here > 0 || a.going > 0 || wanted.some((c) => c.kind === a.kind));
    if (this.refresh) dirty = [0, 0, 660 * this.scale, 250 * this.scale];
    this.refresh = false;
    if (dirty) {
      host().present(SURFACE, ...dirty);
      this.name();
    }
    return Math.max(0, wait - (performance.now() - now));
  }

  /** What a screen reader says. */
  private name(): void {
    const kind = (this.settings["pet.main"] ?? "cloudy") as PetKind;
    const label = this.main?.play.label(this.settings[`pet.name.${kind}`]?.trim() || DEFAULT_NAMES[kind]) ?? "Cloudy";
    if (label !== this.label) call("pet_label", { label: (this.label = label) });
  }

  private sound(name: string): void {
    if (this.settings["sounds.enabled"] !== "1") return;
    // Never stack the same sound within 250 ms.
    const now = performance.now();
    if (now - (this.played.get(name) ?? -1000) < 250) return;
    this.played.set(name, now);
    call("sound", { name });
  }

  // --------------------------------------------------------------- pointer

  /** Tells the cards page what to show; it opens the first time it is needed. */
  private page(): void {
    call("pet_cards", { cards: this.cards && !this.reminder, reminder: this.reminder });
    this.reseat();
  }

  private setCards(open: boolean): void {
    clearTimeout(this.openTimer);
    clearTimeout(this.closeTimer);
    this.openTimer = this.closeTimer = 0;
    if (open === this.cards) return;
    this.cards = open;
    this.page();
  }

  /** Eyes follow the cursor; strokes over the body are pats; hovering opens the cards. */
  private cursor(p: Point & { inside: boolean }): void {
    const [b, e] = [this.body, this.main?.engine];
    if (!b || !e) return;
    e.look((p.x - (b.x + b.width / 2)) / 400, (p.y - (b.y + b.height / 2)) / 400);
    const over = p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
    if (over && !this.press) {
      if (this.lastX !== null) {
        e.stroke(p.x - this.lastX);
        const now = performance.now();
        if (e.patCount > this.pats && now - this.patSent > 1500) {
          this.pats = e.patCount;
          this.patSent = now;
          call("game_event", { kind: "pat" });
        }
      }
      this.lastX = p.x;
    } else this.lastX = null;

    if (p.inside && !this.press?.dragging) {
      clearTimeout(this.closeTimer);
      this.closeTimer = 0;
      if (over && !this.openTimer && !this.cards) this.openTimer = setTimeout(() => this.setCards(true), HOVER_OPEN_MS);
    } else {
      clearTimeout(this.openTimer);
      this.openTimer = 0;
      if (!this.closeTimer && this.cards) this.closeTimer = setTimeout(() => this.setCards(false), HOVER_CLOSE_MS);
    }
  }

  private pointer(): void {
    on<Point>("pointer://down", (p) => (this.press = { ...p, dragging: false }));
    on<Point>("pointer://move", ({ x, y }) => {
      const p = this.press;
      if (!p || p.dragging || Math.hypot(x - p.x, y - p.y) <= DRAG_THRESHOLD) return;
      p.dragging = true;
      this.setCards(false);
      this.main?.engine.dragStart();
      call("pet_drag_start");
    });
    on("pointer://up", () => {
      if (!this.press || this.press.dragging) return;
      this.press = null;
      this.main?.engine.poke();
      this.sound("boing");
    });
    on("pointer://menu", () => call("menu_open"));
    // The core moves the window and streams how fast.
    on<{ vx: number; vy: number }>("pet://drag", ({ vx, vy }) => {
      if (this.press?.dragging) this.main?.engine.dragMove(vx, vy);
    });
    on("pet://drag-end", () => {
      this.press = null;
      this.main?.engine.dragEnd();
      this.sound("boing");
    });
  }
}
