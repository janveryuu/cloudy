import type { DockApp } from "../../dock/useDock";
import { DAMP, ICON, LIFT, SLOT, STIFF, scaleAt } from "../../dock/magnify";
import { host } from "../canvas";
import { Spring, bezier } from "../motion";
import type { Quill, Zone } from "./ink";
import { ITEM_H, type Room, type SlotSize } from "./layout";

/** The app icons: coming and going, swelling, hopping, being dragged (dock/AppIcon.tsx, magnify.ts). */

const COME = { stiffness: 480, damping: 36 };
const SWELL = { stiffness: STIFF, damping: DAMP };
const TAP = { stiffness: 600, damping: 28 };
const DOT = { stiffness: 520, damping: 34 };
const SETTLE = { stiffness: 500, damping: 30 };
/** One hop while an app starts: how high, how long, and for how long at most. */
const HOP = { rise: 7, ms: 620, most: 8000 };
const HOP_EASE = bezier(0.33, 0, 0.2, 1);
/** As far as a picture's edge can be off without anyone seeing. */
const FINE = [0.002, 0.02] as const;

export class Slot implements SlotSize {
  readonly id: string;
  /** 0 gone .. 1 here. */
  private readonly come: Spring;
  private readonly swell = new Spring(1, 1, 0.0015, 0.002);
  private readonly tap = new Spring(1, 1, ...FINE);
  private readonly dotW: Spring;
  private readonly dotA: Spring;
  private readonly hop = new Spring(0);
  /** How far it is drawn from its place: it slides there after others changed places. */
  readonly off = new Spring(0, 0, 0.05, 2);
  private launching: number | null = null;
  dragged = false;
  private readonly lift = new Spring(1, 1, ...FINE);

  constructor(
    public app: DockApp,
    here: boolean,
  ) {
    this.id = app.id;
    this.come = new Spring(here ? 1 : 0, 1, ...FINE);
    this.dotW = new Spring(this.dot());
    this.dotA = new Spring(this.dotShown(), undefined, ...FINE);
  }

  private dot = () => (this.app.active ? 14 : this.app.running ? 4 : 0);
  private dotShown = () => (this.app.running ? (this.app.active ? 0.9 : 0.7) : 0);

  get here(): number {
    return this.come.x;
  }
  get k(): number {
    return this.swell.x;
  }
  /** Its place on the bar is still growing or shrinking. */
  resizing(spread: boolean): boolean {
    return !this.come.still || (spread && this.swell.x !== 1);
  }
  get leaving(): boolean {
    return this.come.to === 0;
  }
  get gone(): boolean {
    return this.leaving && this.come.still;
  }

  update(app: DockApp | null): void {
    this.come.to = app ? 1 : 0;
    if (!app) return;
    this.app = app;
    if (app.running) this.launching = null;
    this.dotW.to = this.dot();
    this.dotA.to = this.dotShown();
  }

  launch(now: number): void {
    if (!this.app.running) this.launching = now;
  }

  press(on: boolean): void {
    this.tap.to = on ? 0.86 : 1;
  }

  /** `reach`: how far the cursor is, or null; `peak`: the largest swell. True while it moves. */
  step(seconds: number, now: number, reach: number | null, peak: number, calm: boolean): boolean {
    this.swell.to = reach === null || peak <= 1 ? 1 : scaleAt(reach, peak);
    this.lift.to = this.dragged ? 1.12 : 1;
    const all: [Spring, { stiffness: number; damping: number }][] = [
      [this.come, COME], [this.swell, SWELL], [this.tap, TAP], [this.dotW, DOT], [this.dotA, DOT], [this.lift, COME],
    ];
    if (!this.dragged) all.push([this.off, COME]);
    let moving = false;
    for (const [s, setup] of all) {
      if (s.still) continue;
      if (calm) s.snap();
      else s.step(seconds, setup);
      moving = true;
    }
    if (this.launching !== null && now - this.launching > HOP.most) this.launching = null;
    if (this.launching !== null && !calm) {
      const half = (((now - this.launching) % HOP.ms) / HOP.ms) * 2;
      this.hop.snap(-HOP.rise * (half < 1 ? HOP_EASE(half) : 1 - HOP_EASE(half - 1)));
      this.hop.to = 0;
      return true;
    }
    if (!this.hop.still) {
      if (calm) this.hop.snap();
      else this.hop.step(seconds, SETTLE);
      moving = true;
    }
    return moving;
  }

  /** `centre`: the slot's middle along the bar, `y`: the bar's top. `upright` turns pictures back on side docks. */
  draw(p: Quill, room: Room, y: number, picture: number[] | undefined, washes: boolean, upright: (x: number, y: number, draw: () => void) => void, zone: Partial<Zone>): void {
    const cx = room.x + room.w / 2 + this.off.x;
    const k = this.swell.x;
    // The part that takes the mouse follows the swollen icon.
    const up = Math.max(0, (k - 1) * (LIFT + ICON) - 4);
    const box = { x: cx - SLOT / 2, y: y + 6, w: SLOT, h: ITEM_H };
    const over = this.leaving ? false : p.zone({ id: `app:${this.id}`, ...box, ...zone, y: box.y - up, h: box.h + up }).over;
    p.at(cx, y + 24, 0.4 + 0.6 * this.come.x, this.come.x, () => {
      if (washes) p.wash(this.id, over, box, 12);
      p.at(cx, y + 24, this.lift.x, 1, () => {
        p.ctx.save();
        // Grows from the middle of its lower edge.
        p.ctx.translate(cx, y + 38 - (k - 1) * LIFT + this.hop.x * k);
        p.ctx.scale(k, k);
        p.ctx.translate(-cx, -(y + 38));
        p.at(cx, y + 24, this.tap.x, 1, () => upright(cx, y + 24, () => this.picture(p, cx - ICON / 2, y + 10, picture)));
        p.ctx.restore();
        const [w, a] = [this.dotW.x, this.dotA.x];
        if (w > 0.1 && a > 0.01) p.at(cx, y + 39.5, 1, a, () => p.box(cx - w / 2, y + 38, w, 3, 1.5, this.app.active ? p.inks.now.text : p.inks.now.muted));
      });
    });
  }

  private picture(p: Quill, x: number, y: number, picture: number[] | undefined): void {
    if (!picture) return p.shimmer(x, y, ICON, ICON, 8, p.inks.now.well, p.inks.now.hover);
    const [id, w = 0, h = 0] = picture;
    if (id !== undefined) return p.ctx.stamp(id, 0, 0, w, h, x, y, ICON, ICON);
    p.box(x, y, ICON, ICON, 8, p.inks.now.well);
    const letter = this.app.name.slice(0, 1).toUpperCase();
    p.text(letter, x + (ICON - p.width(letter, 13, 700)) / 2, y + ICON / 2, 13, 700, p.inks.now.text);
  }
}

/** All slots in order, keeping those that leave until they are gone. */
export class Row {
  slots: Slot[] = [];

  /** `at once`: the first list comes without animation. */
  set(apps: readonly DockApp[], atOnce: boolean): void {
    const wanted = new Map(apps.map((a) => [a.id, a]));
    const old = new Map(this.slots.map((s) => [s.id, s]));
    const next = apps.map((a) => old.get(a.id) ?? new Slot(a, atOnce));
    // Leaving ones stay after the neighbour they had.
    this.slots.forEach((s, i) => {
      if (wanted.has(s.id)) return;
      const before = this.slots.slice(0, i).reverse().find((o) => next.includes(o));
      next.splice(before ? next.indexOf(before) + 1 : 0, 0, s);
    });
    for (const s of next) s.update(wanted.get(s.id) ?? null);
    this.slots = next;
  }

  /** Drops the ones that are gone. True if there were any. */
  sweep(): boolean {
    const n = this.slots.length;
    this.slots = this.slots.filter((s) => !s.gone);
    return this.slots.length !== n;
  }
}

/** The custom Start picture: one frame, or many. */
export class StartPicture {
  private frames: number[] = [];
  private total = 0;
  private at = 0;

  constructor(readonly name: string) {
    // As large as the widest Start button needs.
    this.frames = host().frames(`@start-image/${name}`, 300);
    for (let i = 3; i < this.frames.length; i += 4) this.total += Math.max(20, this.frames[i]!);
  }

  get ok(): boolean {
    return this.frames.length > 0;
  }

  /** The frame to show now, and the milliseconds until the next. */
  frame(now: number, calm: boolean): { picture: number[]; wait: number } {
    const n = this.frames.length / 4;
    if (n < 2 || calm) return { picture: this.frames.slice(0, 3), wait: Infinity };
    if (!this.at) this.at = now;
    let t = (now - this.at) % this.total;
    for (let i = 0; i < n; i++) {
      const ms = Math.max(20, this.frames[i * 4 + 3]!);
      if (t < ms) return { picture: this.frames.slice(i * 4, i * 4 + 3), wait: ms - t };
      t -= ms;
    }
    return { picture: this.frames.slice(0, 3), wait: 20 };
  }

  release(): void {
    for (let i = 0; i < this.frames.length; i += 4) host().drop(this.frames[i]!);
    this.frames = [];
  }
}
