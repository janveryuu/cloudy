import { SLEEP_AFTER_SECONDS, chooseAction, chooseExpression } from "./brain";
import { effortProfile } from "./effort";
import { SPRINGS, createSpring, kick, stepSpring, type Spring } from "./spring";
import type {
  AgentStatus,
  Effort,
  Expression,
  PetAction,
  PetInputs,
  Performance,
} from "./types";

export type ParticleKind =
  | "heart"
  | "sparkle"
  | "note"
  | "zzz"
  | "confetti"
  | "sweat"
  | "dust"
  | "xp";

export interface Particle {
  id: number;
  kind: ParticleKind;
  /** Spawn position in viewBox units, relative to the pet's centre. */
  x: number;
  y: number;
  /** Seconds the particle lives; the renderer animates over this span. */
  life: number;
  born: number;
  hue?: number;
  /** Short text for "xp" particles, e.g. "+5 XP". */
  label?: string;
}

/** Everything the renderer needs for one frame. */
export interface Pose {
  action: PetAction;
  expression: Expression;
  effort: Effort;
  agentStatus: AgentStatus;
  /** Vertical offset, viewBox units (negative = up). */
  bob: number;
  squashX: number;
  squashY: number;
  /** Body rotation in degrees. */
  tilt: number;
  shakeX: number;
  /** Lift of the four legs, 0..1, left to right. */
  legs: [number, number, number, number];
  /** Lift of the two arms, 0..1. */
  arms: [number, number];
  /** 1 = open, 0 = closed (blink). */
  eyeOpen: number;
  lookX: number;
  lookY: number;
  blush: number;
  auraColor: string;
  auraStrength: number;
  orbs: number;
  orbPhase: number;
  speedLines: "none" | "up" | "down" | "side";
  sweat: boolean;
  /** Bell swing angle when the agent needs you. */
  bell: number;
  particles: Particle[];
  time: number;
  /** Pointer velocity while dragging, px/s (down is positive). */
  dragVX: number;
  dragVY: number;
  /** Seconds since the current action started. */
  actionTime: number;
  /** Keys per second, smoothed. */
  typingRate: number;
  /** 0..1 how bored the pet is: the idle beat just before it naps. */
  bored: number;
  /** Softer motion requested. */
  reducedMotion: boolean;
}

/** Actions Pet Lab can hold on, to check each pet's motion. */
export type LabAction = "drag" | "type" | "play" | "bored" | "sleep";

/** Idle this long and the pet gets bored, then sleeps at SLEEP_AFTER_SECONDS. */
export const BORED_AFTER_SECONDS = SLEEP_AFTER_SECONDS - 25;

const PAT_DECAY_PER_SECOND = 0.22;
const PAT_PER_STROKE = 0.28;
const STROKE_MIN_TRAVEL = 6;
const DIZZY_REVERSALS = 6;
const DIZZY_SECONDS = 2.4;
const DONE_SECONDS = 6;

let particleSeq = 0;

export class PetEngine {
  private time = 0;
  private bob = createSpring(0, SPRINGS.body);
  private squash = createSpring(0, SPRINGS.boing);
  private tilt = createSpring(0, SPRINGS.body);
  private eye = createSpring(1, SPRINGS.snappy);
  private blush = createSpring(0.8, SPRINGS.gentle);
  private aura = createSpring(0, SPRINGS.gentle);
  private legs: Spring[] = [0, 1, 2, 3].map(() => createSpring(0, SPRINGS.boing));
  private arms: Spring[] = [0, 1].map(() => createSpring(0, SPRINGS.body));
  private bell = createSpring(0, SPRINGS.boing);

  private nextBlinkAt = 2.5;
  private blinkUntil = 0;
  private keyTimes: number[] = [];
  private keyCount = 0;
  private scrollVelocity = 0;
  private patLevel = 0;
  private strokeDir = 0;
  private strokeTravel = 0;
  private dragging = false;
  private dragVX = 0;
  private dragVY = 0;
  private dragReversals: number[] = [];
  private lastDragSign = 0;
  private dizzyUntil = 0;
  private lastActivity = 0;
  private status: AgentStatus = "idle";
  private statusSince = 0;
  private effort: Effort = "medium";
  private lookX = 0;
  private lookY = 0;
  private orbPhase = 0;
  private particles: Particle[] = [];
  private lastSparkleKey = 0;
  private lastZzz = 0;
  private lastSweat = 0;
  private lastBellRing = 0;
  private performing: { kind: Performance; until: number; since: number } | null = null;

  private lastAction: PetAction = "idle";
  private actionSince = 0;
  private lastLabKey = 0;

  reducedMotion = false;
  private lab: LabAction | null = null;
  /** Completed pat strokes since start (for quests). */
  patCount = 0;

  // ---------------------------------------------------------------- inputs

  /** Pet Lab: hold one action on so it can be inspected (null releases it). */
  setLab(action: LabAction | null): void {
    if (this.lab === "drag" && action !== "drag") this.dragEnd();
    if (action === "drag") this.dragStart();
    if (action === null || action === "drag" || action === "type" || action === "play") this.touch();
    if (action !== "play") this.patLevel = 0;
    this.lab = action;
  }

  setAgent(status: AgentStatus, effort: Effort): void {
    if (status !== this.status) {
      this.status = status;
      this.statusSince = this.time;
      if (status === "done") this.celebrate();
      if (status === "needs-you") this.ringBell();
      if (status === "error") kick(this.squash, -3);
    }
    this.effort = effort;
  }

  key(): void {
    this.touch();
    this.keyTimes.push(this.time);
    this.keyCount += 1;
    const leg = this.keyCount % 2 === 0 ? [0, 2] : [1, 3];
    for (const i of leg) kick(this.legs[i]!, 9);
    kick(this.squash, 1.4);
    if (this.time - this.lastSparkleKey > 0.35 && this.keyCount % 3 === 0) {
      this.lastSparkleKey = this.time;
      this.spawn("sparkle", rand(-9, 9), rand(-10, -4), 0.7);
    }
  }

  scroll(deltaY: number): void {
    this.touch();
    this.scrollVelocity += deltaY * 2;
  }

  /** Pointer moved across the pet while not dragging (dx in screen px). */
  stroke(dx: number): void {
    if (this.dragging || dx === 0) return;
    const dir = Math.sign(dx);
    if (dir === this.strokeDir) {
      this.strokeTravel += Math.abs(dx);
      return;
    }
    if (this.strokeTravel >= STROKE_MIN_TRAVEL) {
      this.patLevel = Math.min(1, this.patLevel + PAT_PER_STROKE);
      this.patCount += 1;
      this.touch();
      kick(this.squash, -2.2);
      this.spawn("heart", rand(-8, 8), -12, 1.4);
    }
    this.strokeDir = dir;
    this.strokeTravel = Math.abs(dx);
  }

  poke(): void {
    this.touch();
    kick(this.squash, 6);
    kick(this.bob, -18);
  }

  dragStart(): void {
    this.touch();
    this.dragging = true;
    this.dragReversals = [];
    kick(this.squash, -4);
  }

  /** Pointer velocity in px/s while dragging (vy optional, down is positive). */
  dragMove(vx: number, vy = 0): void {
    this.dragVX = vx;
    this.dragVY = vy;
    const sign = Math.sign(vx);
    if (Math.abs(vx) > 600 && sign !== 0 && sign !== this.lastDragSign) {
      this.lastDragSign = sign;
      this.dragReversals.push(this.time);
    }
    this.dragReversals = this.dragReversals.filter((t) => this.time - t < 1.2);
    if (this.dragReversals.length >= DIZZY_REVERSALS) {
      this.dizzyUntil = this.time + DIZZY_SECONDS;
    }
  }

  dragEnd(): void {
    this.dragging = false;
    this.dragVX = 0;
    this.dragVY = 0;
    kick(this.squash, 7);
    this.spawn("dust", -7, 9, 0.6);
    this.spawn("dust", 7, 9, 0.6);
  }

  /** Play a one-off performance (drink water, stretch, cheer) for a few seconds. */
  perform(kind: Performance, xp?: number): void {
    this.touch();
    const seconds = kind === "drink" ? 2.6 : kind === "stretch" ? 2.8 : 2.2;
    this.performing = { kind, since: this.time, until: this.time + seconds };
    kick(this.squash, kind === "stretch" ? -5 : 4);
    if (kind === "cheer") {
      for (let i = 0; i < 12; i++) this.spawn("confetti", rand(-13, 13), rand(-16, -6), rand(1, 1.7), rand(0, 360));
      this.spawn("sparkle", -9, -12, 0.9);
      this.spawn("sparkle", 9, -13, 0.9);
    }
    if (xp && xp > 0) this.spawnXp(xp);
  }

  /** Floating "+N XP" label above the pet. */
  spawnXp(amount: number): void {
    const p: Particle = { id: ++particleSeq, kind: "xp", x: 0, y: -16, life: 1.6, born: this.time, label: `+${amount} XP` };
    this.particles.push(p);
  }

  /** Where the cursor is, normalised -1..1 around the pet, for eye tracking. */
  look(x: number, y: number): void {
    this.lookX = clamp(x, -1, 1);
    this.lookY = clamp(y, -1, 1);
  }

  // ----------------------------------------------------------------- frame

  tick(dt: number): Pose {
    this.time += dt;
    const t = this.time;
    const profile = effortProfile(this.effort);
    const rm = this.reducedMotion;

    // Pet Lab holds: fake the inputs that lead to each action.
    if (this.lab === "drag") {
      this.dragging = true;
      this.dragVX = Math.sin(t * 1.3) * 700;
      this.dragVY = Math.cos(t * 1.1) * 200;
    }
    if (this.lab === "type" && t - this.lastLabKey > 0.16) {
      this.lastLabKey = t;
      this.key();
    }
    if (this.lab === "play") this.patLevel = Math.max(this.patLevel, 0.5);
    if (this.lab === "bored") this.lastActivity = t - (BORED_AFTER_SECONDS + 4);
    if (this.lab === "sleep") this.lastActivity = t - (SLEEP_AFTER_SECONDS + 1);

    // Smoothed activity signals.
    this.keyTimes = this.keyTimes.filter((k) => t - k < 1.5);
    const typingRate = this.keyTimes.length / 1.5;
    this.scrollVelocity *= Math.exp(-dt * 6);
    this.patLevel = Math.max(0, this.patLevel - PAT_DECAY_PER_SECOND * dt);

    // "done" fades back to idle on its own.
    let status = this.status;
    if (status === "done" && t - this.statusSince > DONE_SECONDS) {
      status = this.status = "idle";
    }

    const inputs: PetInputs = {
      idleSeconds: t - this.lastActivity,
      dragging: this.dragging,
      patLevel: this.patLevel,
      typingRate,
      scrollVelocity: this.scrollVelocity,
      agentStatus: status,
      effort: this.effort,
      reducedMotion: rm,
    };
    if (this.performing && t > this.performing.until) this.performing = null;
    const performing = this.performing;
    const action: PetAction =
      performing && !this.dragging ? performing.kind : chooseAction(inputs);
    if (action !== this.lastAction) {
      this.lastAction = action;
      this.actionSince = t;
    }
    const idleSeconds = t - this.lastActivity;
    const bored = action === "idle" ? clamp((idleSeconds - BORED_AFTER_SECONDS) / 2, 0, 1) : 0;
    const dizzy = t < this.dizzyUntil && this.lab !== "drag";
    const dragSpeed = Math.hypot(this.dragVX, this.dragVY);
    const expression: Expression =
      action === "drag" && !dizzy
        ? dragSpeed > 900 ? "surprised" : "happy"
        : action === "drink" || action === "stretch" ? "happy" : action === "cheer" ? "joy" : chooseExpression(action, inputs, dizzy);

    // Tempo: working pets move at the effort's pace.
    const tempo = action === "agent-work" || action === "type" ? profile.tempo : 1;
    const amp = rm ? 0.35 : 1;

    // Body targets per action.
    let bobTarget = 0;
    let tiltTarget = 0;
    let squashTarget = Math.sin(t * 2.1 * tempo) * 0.035 * amp; // breathing
    switch (action) {
      case "idle":
        bobTarget = Math.sin(t * 1.6) * 0.9 * amp;
        break;
      case "sleep":
        bobTarget = 1.2;
        squashTarget = 0.06 + Math.sin(t * 1.1) * 0.05 * amp;
        if (t - this.lastZzz > 1.6) {
          this.lastZzz = t;
          this.spawn("zzz", 7, -12, 2.4);
        }
        break;
      case "drag":
        // Dangles like a held plushie: swings behind the pull, lags vertical moves,
        // stretches a little while lifted, and sways gently when held still.
        bobTarget = clamp(this.dragVY * 0.004, -3, 3) * amp;
        tiltTarget =
          (clamp(-this.dragVX * 0.03, -30, 30) + Math.sin(t * 4.2) * 5 * Math.max(0, 1 - dragSpeed / 500)) * amp;
        squashTarget = -0.07 * amp + Math.sin(t * 6) * 0.02 * amp;
        break;
      case "pat":
        bobTarget = 0.6;
        squashTarget = 0.08 + this.patLevel * 0.1;
        tiltTarget = Math.sin(t * 3) * 4 * amp;
        break;
      case "type":
        bobTarget = Math.sin(t * 14 * tempo) * 0.5 * amp;
        break;
      case "scroll":
        bobTarget = clamp(this.scrollVelocity * 0.004, -3, 3) * amp;
        break;
      case "agent-work":
        bobTarget = Math.sin(t * 3.2 * tempo) * (0.6 + profile.intensity) * amp;
        tiltTarget = Math.sin(t * 1.7 * tempo) * 2 * profile.intensity * amp;
        break;
      case "needs-you": {
        const hop = Math.abs(Math.sin(t * 5));
        bobTarget = -hop * 3 * amp;
        if (t - this.lastBellRing > 2.2) this.ringBell();
        break;
      }
      case "done": {
        const since = t - this.statusSince;
        bobTarget = since < 1.6 ? -Math.abs(Math.sin(since * 7)) * 6 * amp : Math.sin(t * 2) * 0.8;
        break;
      }
      case "error":
        tiltTarget = Math.sin(t * 18) * 3 * amp * Math.max(0, 1 - (t - this.statusSince));
        break;
      case "drink": {
        const p = t - (performing?.since ?? t);
        tiltTarget = -8 * Math.min(1, p * 2) * amp; // lean back to sip
        bobTarget = Math.sin(t * 6) * 0.4 * amp;
        break;
      }
      case "stretch": {
        const p = t - (performing?.since ?? t);
        squashTarget = -0.12 * Math.sin(Math.min(Math.PI, p * 1.6)) * amp; // grow tall
        tiltTarget = Math.sin(p * 2.2) * 6 * amp;
        break;
      }
      case "cheer":
        bobTarget = -Math.abs(Math.sin(t * 8)) * 5 * amp;
        break;
    }
    if (dizzy) tiltTarget += Math.sin(t * 9) * 9 * amp;

    this.bob.target = bobTarget;
    this.tilt.target = tiltTarget;
    this.squash.target = squashTarget;

    // Legs: typing kicks them (via key()); agent work makes them tap on tempo.
    this.legs.forEach((leg, i) => {
      let target = 0;
      if (action === "agent-work" && this.effort !== "low") {
        const phase = t * 7 * tempo + (i % 2) * Math.PI;
        target = Math.max(0, Math.sin(phase)) * 0.6 * profile.intensity;
      }
      if (action === "drag") target = 0.5 + Math.sin(t * (10 + Math.min(dragSpeed, 1500) / 150) + i * 1.3) * 0.35 * amp;
      leg.target = target;
    });

    // Arms: wave on done, flail on needs-you, type on agent work.
    this.arms.forEach((arm, i) => {
      let target = 0;
      if (action === "done" || action === "cheer") target = 0.5 + Math.sin(t * 10 + i * Math.PI) * 0.5;
      else if (action === "stretch") target = 1.1;
      else if (action === "drink") target = i === 1 ? 0.9 : 0.2;
      else if (action === "needs-you") target = 0.9;
      else if (action === "agent-work" || action === "type")
        target = Math.max(0, Math.sin(t * 9 * tempo + i * Math.PI)) * 0.7;
      else if (action === "drag") target = 0.75 + Math.sin(t * 7 + i * Math.PI) * 0.15 * amp;
      arm.target = target;
    });

    // Blink.
    if (t > this.nextBlinkAt) {
      this.blinkUntil = t + 0.12;
      this.nextBlinkAt = t + rand(2, 6);
    }
    this.eye.target = t < this.blinkUntil ? 0 : 1;

    this.blush.target = action === "pat" ? 0.9 + this.patLevel * 0.1 : 0.8;
    const auraFor =
      action === "agent-work" || action === "type" ? profile.auraStrength : 0;
    this.aura.target = auraFor;
    this.orbPhase += dt * (0.8 + profile.intensity * 2.2) * (rm ? 0.3 : 1);

    // Sweat on max effort.
    if (action === "agent-work" && profile.sweat && t - this.lastSweat > 1.4) {
      this.lastSweat = t;
      this.spawn("sweat", 10, -6, 1);
    }

    for (const s of [this.bob, this.squash, this.tilt, this.eye, this.blush, this.aura, this.bell, ...this.legs, ...this.arms]) {
      stepSpring(s, dt);
    }

    this.particles = this.particles.filter((p) => t - p.born < p.life);

    const shakeX =
      action === "agent-work" && !rm
        ? Math.sin(t * 61) * profile.shake + Math.sin(t * 37) * profile.shake * 0.5
        : 0;

    let speedLines: Pose["speedLines"] = "none";
    if (action === "scroll") speedLines = this.scrollVelocity < 0 ? "up" : "down";
    else if (action === "agent-work" && profile.speedLines) speedLines = "side";

    return {
      action,
      expression,
      effort: this.effort,
      agentStatus: status,
      bob: this.bob.value,
      squashX: 1 - this.squash.value * 0.5,
      squashY: 1 + this.squash.value,
      tilt: this.tilt.value,
      shakeX,
      legs: this.legs.map((l) => clamp(l.value, -0.2, 1.2)) as Pose["legs"],
      arms: this.arms.map((a) => clamp(a.value, -0.2, 1.2)) as Pose["arms"],
      eyeOpen: clamp(this.eye.value, 0, 1),
      lookX: this.lookX,
      lookY: this.lookY,
      blush: this.blush.value,
      auraColor: profile.auraColor,
      auraStrength: Math.max(0, this.aura.value),
      orbs: action === "agent-work" ? profile.orbs : 0,
      orbPhase: this.orbPhase,
      speedLines,
      sweat: action === "agent-work" && profile.sweat,
      bell: this.bell.value,
      particles: this.particles,
      time: t,
      dragVX: this.dragVX,
      dragVY: this.dragVY,
      actionTime: t - this.actionSince,
      typingRate,
      bored,
      reducedMotion: rm,
    };
  }

  // --------------------------------------------------------------- helpers

  private touch(): void {
    this.lastActivity = this.time;
  }

  private celebrate(): void {
    kick(this.squash, 5);
    for (let i = 0; i < 10; i++) {
      this.spawn("confetti", rand(-12, 12), rand(-14, -6), rand(1, 1.6), rand(0, 360));
    }
    this.spawn("heart", 0, -14, 1.6);
  }

  private ringBell(): void {
    this.lastBellRing = this.time;
    kick(this.bell, 260);
  }

  /** Seconds into the current performance, for props that animate over it. */
  performanceProgress(): number {
    return this.performing ? this.time - this.performing.since : 0;
  }

  private spawn(kind: ParticleKind, x: number, y: number, life: number, hue?: number): void {
    if (this.reducedMotion && kind !== "heart" && kind !== "zzz") return;
    if (this.particles.length > 40) return;
    const p: Particle = { id: ++particleSeq, kind, x, y, life, born: this.time };
    if (hue !== undefined) p.hue = hue;
    this.particles.push(p);
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function rand(lo: number, hi: number): number {
  return lo + Math.random() * (hi - lo);
}
