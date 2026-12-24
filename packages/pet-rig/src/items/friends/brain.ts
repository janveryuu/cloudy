import type { AgentStatus, PetAction } from "../../types";

/**
 * A friend's little mind: where it goes and what it feels like doing. It lives
 * in the pet engine and steps with it, so walking, chasing and napping carry on
 * smoothly whatever the agent does. How each friend plays an act is in
 * moves.ts; positions are pet units, times seconds.
 */

export type FriendAct = "sit" | "walk" | "play" | "watch" | "jump" | "alert" | "chase" | "sleep" | "pounce";

export interface FriendKind {
  /** Swims or flies: wanders in the air, and circles the pet. */
  air: boolean;
  /** Units per second at a stroll. */
  speed: number;
  /** Seconds its signature move takes. */
  play: number;
  /** Goes after the cursor when it comes near. */
  hunts?: boolean;
  /** Path of the signature move, for flyers. */
  path?: "orbit" | "eight";
}

export const FRIEND_KINDS: Record<string, FriendKind> = {
  kitten: { air: false, speed: 8, play: 1.7, hunts: true },
  duckling: { air: false, speed: 5, play: 3 },
  owl: { air: false, speed: 5, play: 2.6 },
  robot: { air: false, speed: 6, play: 2.2 },
  parrot: { air: false, speed: 6, play: 3.2 },
  frog: { air: false, speed: 9, play: 1.8 },
  friend_moth: { air: true, speed: 6, play: 4.6, path: "orbit" },
  friend_snail: { air: false, speed: 1.6, play: 2.8 },
  friend_fox: { air: false, speed: 8, play: 2.2, hunts: true },
  friend_otter: { air: false, speed: 5.5, play: 3 },
  friend_axolotl: { air: true, speed: 6, play: 2.6 },
  friend_puffin: { air: false, speed: 4.5, play: 2.6 },
  friend_jelly: { air: true, speed: 2.6, play: 3.2 },
  friend_turtle: { air: false, speed: 2.2, play: 3.4 },
  friend_manta: { air: true, speed: 6, play: 6, path: "eight" },
  friend_firefly: { air: true, speed: 7, play: 4.4, path: "orbit" },
};

export interface FriendWorld {
  action: PetAction;
  status: AgentStatus | null;
  typing: boolean;
  /** Sideways drag speed, -1..1. */
  pull: number;
  /** Cursor, pet units; `cursorAge` is seconds since it last moved. */
  cursor: { x: number; y: number };
  cursorAge: number;
  /** 0..1, how hard the agent works. */
  energy: number;
}

/** Everything the friend's drawing needs for one frame. */
export interface FriendPose {
  t: number;
  x: number;
  /** Height of its anchor: ground friends stay at 0, flyers go up (negative). */
  y: number;
  act: FriendAct;
  /** 0..1 through a timed act. */
  p: number;
  /** Seconds in the act. */
  at: number;
  /** 1 as drawn (facing left), -1 mirrored; passes through 0 while turning. */
  face: number;
  /** 0..1, how fast it is walking, swimming or flying. */
  go: number;
  /** Distance covered so far: feet and wings step with it. */
  dist: number;
  /** Lean of a flyer into its path, degrees. */
  lean: number;
  /** Eyes: 1 open, 0 shut. */
  eye: number;
  lookX: number;
  lookY: number;
  /** 0..1, curled up. */
  sleepy: number;
  /** 0..1, over the moon: eyes smile. */
  happy: number;
  /** Goes round the back of the pet. */
  behind: boolean;
  energy: number;
  status: AgentStatus | null;
  typing: boolean;
  /** Changes with every new act, for variety. */
  seed: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const near = (v: number, to: number, rate: number, dt: number) => v + (to - v) * (1 - Math.exp(-rate * dt));

/** The stage friends keep to, pet units. */
const STAGE = { left: -32, right: 32 };
const TAU = Math.PI * 2;

export class FriendBrain {
  private readonly kind: FriendKind;
  private x: number;
  private y = 0;
  private toX: number;
  private toY = 0;
  private act: FriendAct = "sit";
  private at = 0;
  private dur = 2.2;
  private side: 1 | -1 = 1;
  private face = 1;
  private go = 0;
  private dist = 0;
  private lean = 0;
  private eye = 1;
  private nextBlink = 1.4;
  private lookX = 0;
  private lookY = 0;
  private sleepy = 0;
  private happy = 0;
  private behind = false;
  private seed = 0;
  private lag = 0;
  private lastAction: PetAction = "idle";
  private restPounce = 0;
  /** Where the current act began. */
  private x0 = 0;
  private y0 = 0;

  /**
   * home: where it likes to sit (left of the pet); reach: the pet's half width;
   * half: its own half width.
   */
  constructor(
    readonly id: string,
    private readonly home: number,
    private readonly reach: number,
    private readonly half: number,
    private readonly rng: () => number = Math.random,
  ) {
    this.kind = FRIEND_KINDS[id] ?? { air: false, speed: 5, play: 2 };
    this.x = this.toX = this.x0 = home;
  }

  step(dt: number, t: number, w: FriendWorld): FriendPose {
    this.at += dt;
    this.restPounce -= dt;
    this.react(w);
    if (this.at >= this.dur) this.next(w);
    this.move(dt, w);

    // Eyes: blink now and then, follow the cursor, the pet or its work.
    this.nextBlink -= dt;
    if (this.nextBlink < -0.13) this.nextBlink = this.rng() < 0.2 ? 0.16 : this.rand(1.8, 5);
    const shut = this.nextBlink < 0 || this.sleepy > 0.6;
    this.eye = near(this.eye, shut ? 0 : 1, 34, dt);
    const gaze = this.gaze(w);
    this.lookX = near(this.lookX, gaze.x, 9, dt);
    this.lookY = near(this.lookY, gaze.y, 9, dt);
    this.sleepy = near(this.sleepy, this.act === "sleep" ? 1 : 0, this.act === "sleep" ? 1.6 : 5, dt);
    this.happy = near(this.happy, this.act === "jump" || (w.action === "pat" && this.act !== "sleep") ? 1 : 0, 9, dt);

    return {
      t,
      x: this.x + this.lag,
      y: this.y,
      act: this.act,
      p: clamp(this.at / this.dur, 0, 1),
      at: this.at,
      face: Math.abs(this.face) < 0.12 ? 0.12 * (Math.sign(this.face) || 1) : this.face,
      go: this.go,
      dist: this.dist,
      lean: this.lean,
      eye: this.eye,
      lookX: this.lookX,
      lookY: this.lookY,
      sleepy: this.sleepy,
      happy: this.happy,
      behind: this.behind,
      energy: w.energy,
      status: w.status,
      typing: w.typing,
      seed: this.seed,
    };
  }

  /** Shows off its signature move right away. */
  show(): void {
    if (this.act === "chase") return;
    this.play();
  }

  /** Things that interrupt whatever it was doing. */
  private react(w: FriendWorld): void {
    const fresh = w.action !== this.lastAction;
    this.lastAction = w.action;
    if (w.action === "drag") {
      if (this.act !== "chase") this.start("chase", Infinity);
      return;
    }
    if (this.act === "chase") return this.start("sit", 0.8);
    if (w.action === "sleep") {
      if (this.act === "sleep" || this.act === "walk") return;
      // Trots over to lie down beside the pet.
      if (Math.abs(this.x - this.nearest()) > 1.5 || this.y < -3) this.walk(this.nearest(), 0);
      else this.start("sleep", Infinity);
      return;
    }
    if (this.act === "sleep") return this.start("sit", 1.4);
    if ((w.action === "done" || w.action === "cheer") && fresh) return this.start("jump", 2.6);
    if (w.action === "needs-you") {
      if (this.act !== "alert") this.start("alert", Infinity);
      return;
    }
    if (this.act === "alert") return this.start("sit", 1);
    if (this.kind.hunts && this.act !== "pounce" && this.act !== "jump" && this.restPounce <= 0 && w.cursorAge < 0.6) {
      const [dx, dy] = [w.cursor.x - this.x, w.cursor.y - 4];
      if (Math.abs(dx) > 3 && Math.abs(dx) < 17 && Math.abs(dy) < 13) {
        this.side = dx < 0 ? 1 : -1;
        this.toX = clamp(this.x + clamp(dx, -9, 9), STAGE.left + this.half, STAGE.right - this.half);
        this.restPounce = this.rand(5, 9);
        this.start("pounce", 1.15);
      }
    }
  }

  /** The last act is over: what now? */
  private next(w: FriendWorld): void {
    const busy = w.action === "agent-work" || w.action === "type";
    if (w.action === "sleep") return void (this.act === "walk" && this.start("sleep", Infinity));
    // Never rests out of sight behind the pet.
    if (Math.abs(this.x) < this.reach) return this.walk(this.nearest(), this.y);
    // After any outing it takes a breather; busy friends watch the pet work.
    if (this.act !== "sit" && this.act !== "watch") return this.start(busy ? "watch" : "sit", this.rand(1.4, 3.4));
    const dice = this.rng();
    if (dice < (busy ? 0.3 : 0.42)) return this.play();
    if (dice < (busy ? 0.45 : 0.85)) return this.stroll();
    this.start(busy ? "watch" : "sit", this.rand(2, 4));
  }

  private play(): void {
    // Plays away from the pet, where there is room.
    if (!this.kind.air) this.side = this.x < 0 ? 1 : -1;
    this.start("play", this.kind.play);
  }

  private stroll(): void {
    const left = STAGE.left + this.half;
    const room = Math.max(1.5, this.home - left);
    if (this.kind.air) {
      const right = this.rng() < 0.3 ? -1 : 1;
      return this.walk(right * -this.rand(this.reach + 2, 25), -this.rand(0, 13));
    }
    // Now and then it trots round the back to the pet's other side.
    if (this.rng() < 0.28) return this.walk(this.x < 0 ? -this.home : this.home, 0);
    const spot = left + this.rng() * room;
    this.walk(this.x < 0 ? spot : -spot, 0);
  }

  private walk(x: number, y: number): void {
    this.toX = x;
    this.toY = y;
    this.side = x < this.x ? 1 : -1;
    const far = Math.hypot(x - this.x, y - this.y);
    this.start("walk", Math.max(0.5, far / this.kind.speed));
  }

  private nearest(): number {
    return this.x > 0 ? -this.home : this.home;
  }

  private start(act: FriendAct, dur: number): void {
    this.act = act;
    this.at = 0;
    this.dur = dur;
    this.seed = this.rng();
    // Sitting still it looks out at you; watching, it turns to the pet.
    if (act === "watch") this.side = this.x < 0 ? -1 : 1;
  }

  private move(dt: number, w: FriendWorld): void {
    const { act, kind } = this;
    const [x0, y0] = [this.x, this.y];
    let go = 0;
    if (act === "walk" || act === "pounce") {
      // A pounce crouches first, then lands on the spot.
      const wait = act === "pounce" ? 0.55 : 0;
      const left = Math.max(dt, (act === "pounce" ? 0.85 : this.dur) - this.at);
      if (this.at >= wait) {
        this.x += (this.toX - this.x) * Math.min(1, dt / left);
        this.y += (this.toY - this.y) * Math.min(1, dt / left);
      }
      go = act === "walk" ? 1 : 0;
    } else if (act === "play" && kind.path) {
      // Out from where it hovers, round the pet, and back to the same spot.
      const q = clamp(this.at / this.dur, 0, 1);
      const a = q * q * (3 - 2 * q) * TAU;
      const s = this.x0 < 0 ? 1 : -1;
      const wide = Math.max(this.reach + 5, Math.abs(this.x0));
      const ease = Math.sin(Math.PI * q);
      if (kind.path === "orbit") {
        this.x = -s * Math.cos(a) * (Math.abs(this.x0) + (wide - Math.abs(this.x0)) * ease);
        this.y = this.y0 - Math.sin(a) * 5 - 3 * ease;
        this.behind = Math.sin(a) > 0;
      } else {
        this.x = -s * Math.cos(a) * Math.abs(this.x0);
        this.y = this.y0 + Math.sin(a * 2) * 6 - 5 * ease;
        this.behind = Math.sin(a) > 0;
      }
      go = ease;
      const vx = this.x - x0;
      if (Math.abs(vx) > 0.005) this.side = vx < 0 ? 1 : -1;
    } else if (kind.air && act !== "sleep") {
      // Holds its place on the breeze.
      this.y = near(this.y, clamp(this.y, -14, 0), 1, dt);
    }
    if (act !== "play") {
      this.x0 = this.x;
      this.y0 = this.y;
      // Between the two sides the pet stands in the way: pass behind it.
      this.behind = Math.abs(this.x) < this.reach + this.half * 0.55;
    }

    // Pulled along: the pet stays in the middle of the window, so the friend trails.
    const trail = act === "chase" ? clamp(-w.pull * 9, STAGE.left + this.half - 3 - this.x, 9) : 0;
    this.lag = near(this.lag, trail, act === "chase" ? 5 : 3.5, dt);
    if (act === "chase") {
      go = clamp(Math.abs(w.pull) * 1.6, 0, 1);
      if (Math.abs(w.pull) > 0.08) this.side = w.pull < 0 ? 1 : -1;
      this.dist += Math.abs(w.pull) * 26 * dt;
    } else if (Math.abs(this.lag) > 0.6) {
      go = Math.max(go, 0.6);
      this.dist += 9 * dt;
    }
    this.go = near(this.go, go, 12, dt);
    this.dist += Math.hypot(this.x - x0, this.y - y0);
    const climb = dt > 0 ? (this.y - y0) / dt : 0;
    this.lean = near(this.lean, kind.air ? clamp(-climb * 1.6, -16, 16) : 0, 6, dt);
    this.face = near(this.face, this.side, 14, dt);
  }

  private gaze(w: FriendWorld): { x: number; y: number } {
    if (this.act === "sleep") return { x: 0, y: 0.6 };
    if (this.act === "chase") return { x: 0, y: -0.9 };
    // Looks are in the drawing's own frame: mirrored friends look the other way.
    const flip = this.side;
    const toPet = { x: this.x < 0 ? 1 : -1, y: w.typing ? 0.35 : -0.35 };
    if (this.act === "watch") return { x: toPet.x * flip, y: toPet.y };
    if (this.act === "sit" && w.cursorAge < 3) {
      const [dx, dy] = [w.cursor.x - this.x, w.cursor.y - 2];
      const d = Math.max(8, Math.hypot(dx, dy));
      return { x: (dx / d) * flip, y: dy / d };
    }
    if (this.act === "sit" && this.seed < 0.35) return { x: toPet.x * flip, y: toPet.y };
    return { x: 0, y: 0 };
  }

  private rand(lo: number, hi: number): number {
    return lo + this.rng() * (hi - lo);
  }
}
