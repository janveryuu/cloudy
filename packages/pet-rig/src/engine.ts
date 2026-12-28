import { SLEEP_AFTER_SECONDS, chooseAction, chooseExpression } from "./brain";
import { effortProfile } from "./effort";
import { SPRINGS, createSpring, kick, stepSpring, type Spring } from "./spring";
import { FriendBrain, type FriendPose } from "./items/friends/brain";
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
  /** Paws are on the keyboard (you typing, or the agent writing). */
  typing: boolean;
  /** How far each paw is pressed into a key, 0..1 (left, right). */
  press: [number, number];
  /** Glow of each keyboard key, 0..1: KEY_SLOTS letter keys, then the space bar. */
  keys: number[];
  /** Key strikes so far; props use it to grow lines of code as the pet types. */
  strikes: number;
  /** Seconds the agent has been in its current status. */
  statusTime: number;
  /** 0..1 how much is going on, smoothed; auras grow with it. */
  energy: number;
  /** Seconds on a clock that runs faster with energy. */
  flow: number;
  /** The friend beside the pet, if it has one. */
  friend: FriendPose | null;
}

/** Letter keys on the pet's keyboard (left paw takes the first half). */
export const KEY_SLOTS = 10;

/** Where the magnifying glass sits while searching, relative to its rest spot. */
export function glassOffset(statusTime: number): { x: number; y: number } {
  return { x: Math.sin(statusTime * 1.25) * 3, y: Math.sin(statusTime * 2.1) * 1.5 };
}

/** Seconds per line of reading, and per page. */
export const READ_LINE_SECONDS = 1.5;
export const READ_PAGE_SECONDS = 6;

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
/** Sleep starts with a yawn this long, then the pet settles down. */
export const YAWN_SECONDS = 1.4;
/** The cursor has to sit still this long before an idle pet looks around. */
const LOOK_AROUND_AFTER = 2.5;

type FidgetKind = "look" | "shift" | "hop" | "blink";
const FIDGETS: FidgetKind[] = ["look", "look", "shift", "hop", "blink"];
const FIDGET_SECONDS: Record<FidgetKind, number> = { look: 1.6, shift: 1.8, hop: 0.55, blink: 0.3 };

/** look() takes 400 px as 1; the desktop pet is 220 px for 52 units. */
const CURSOR_UNITS = 400 / (220 / 52);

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
  private gazeX = createSpring(0, SPRINGS.snappy);
  private gazeY = createSpring(0, SPRINGS.snappy);

  // Typing: which paw strikes next, how pressed each paw is, which keys glow.
  private nextPaw = 0;
  private lastPaw = 1;
  private press: [number, number] = [0, 0];
  private keyGlow: number[] = new Array(KEY_SLOTS + 1).fill(0);
  private strikes = 0;
  private nextAgentKey = 0;
  private agentRun = 0;
  private urgent = false;
  private inputListeners = new Set<() => void>();

  /** Interrupt a sleeping frame timer without polling at the display rate. */
  onInput(listener: () => void): () => void {
    this.inputListeners.add(listener);
    return () => this.inputListeners.delete(listener);
  }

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
  private particles: Particle[] = [];
  private lastSparkleKey = 0;
  private lastZzz = 0;
  private lastSweat = 0;
  private lastBellRing = 0;
  private lookMovedAt = 0;
  private fidget: { kind: FidgetKind; since: number; until: number; x: number; y: number; side: number } | null = null;
  private nextFidgetAt = 5;
  private errorSweat = false;
  private energy = 0.15;
  private flow = 0;
  private friend: FriendBrain | null = null;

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
      if (status === "error") {
        kick(this.squash, -3);
        this.errorSweat = false;
      }
    }
    this.effort = effort;
  }

  /** You pressed a key somewhere on the system. */
  key(): void {
    this.touch();
    this.keyTimes.push(this.time);
    this.keyCount += 1;
    this.strike(0.9);
    if (this.time - this.lastSparkleKey > 0.35 && this.keyCount % 3 === 0) {
      this.lastSparkleKey = this.time;
      this.spawn("sparkle", rand(-9, 9), rand(-10, -4), 0.7);
    }
  }

  /**
   * True once after anything that must show on the very next frame (a key
   * strike). The render loop checks it to skip its frame budget.
   */
  takeUrgent(): boolean {
    const u = this.urgent;
    this.urgent = false;
    return u;
  }

  /** One paw hits one key. Paws alternate like real two-handed typing. */
  private strike(force: number): void {
    const paw = this.nextPaw;
    this.nextPaw = 1 - paw;
    this.lastPaw = paw;
    this.press[paw] = 1;
    // Each paw owns its half of the keyboard; now and then a thumb hits space.
    const half = KEY_SLOTS / 2;
    const slot = Math.random() < 0.14 ? KEY_SLOTS : paw * half + Math.floor(Math.random() * half);
    this.keyGlow[slot] = 1;
    this.strikes += 1;
    this.urgent = true;
    kick(this.squash, 0.7 * force);
    kick(this.tilt, (paw === 0 ? -6 : 6) * force);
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
    // A faster drop lands harder.
    const fall = Math.min(Math.max(this.dragVY, 0), 1500) / 300;
    this.dragging = false;
    this.dragVX = 0;
    this.dragVY = 0;
    kick(this.squash, 6 + fall);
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
    const nx = clamp(x, -1, 1);
    const ny = clamp(y, -1, 1);
    if (Math.abs(nx - this.lookX) + Math.abs(ny - this.lookY) > 0.04) this.lookMovedAt = this.time;
    this.lookX = nx;
    this.lookY = ny;
  }

  /**
   * The friend that keeps the pet company: where it sits, the pet's half
   * width, and its own. Null when there is none.
   */
  setFriend(next: { id: string; home: number; reach: number; half: number } | null): void {
    const key = next ? `${next.id}/${next.home}` : "";
    if (key === this.friendKey) return;
    this.friendKey = key;
    this.friend = next ? new FriendBrain(next.id, next.home, next.reach, next.half) : null;
  }
  private friendKey = "";

  /** Store: have the friend show its signature move now. */
  friendShow(): void {
    this.friend?.show();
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
    // A struck key springs back within ~0.1 s; its glow fades a bit slower.
    const pressDecay = Math.exp(-dt / 0.06);
    this.press[0] *= pressDecay;
    this.press[1] *= pressDecay;
    const glowDecay = Math.exp(-dt / 0.14);
    for (let i = 0; i < this.keyGlow.length; i++) this.keyGlow[i]! *= glowDecay;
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
      // Waking up: a startled little stretch and a double blink.
      if (this.lastAction === "sleep") {
        kick(this.squash, -4);
        this.blinkUntil = t + 0.1;
        this.nextBlinkAt = t + 0.25;
      }
      this.lastAction = action;
      this.actionSince = t;
    }
    const idleSeconds = t - this.lastActivity;
    const statusTime = t - this.statusSince;
    const working = action === "agent-work";
    // Running a command: type it for a moment, then watch the output.
    const agentTyping = working && (status === "writing" || (status === "running" && statusTime < 1.1));
    const typing = action === "type" || agentTyping;
    if (agentTyping) this.agentKeys(t, profile.keysPerSecond);
    const bored = action === "idle" ? clamp((idleSeconds - BORED_AFTER_SECONDS) / 2, 0, 1) : 0;
    const dizzy = t < this.dizzyUntil && this.lab !== "drag";
    const dragSpeed = Math.hypot(this.dragVX, this.dragVY);
    const actionTime = t - this.actionSince;
    const yawning = action === "sleep" && actionTime < YAWN_SECONDS;
    if (action === "idle" && !rm) this.idleFidget(t);
    else this.fidget = null;
    const fidget = this.fidget;
    const fidgetP = fidget ? clamp((t - fidget.since) / (fidget.until - fidget.since), 0, 1) : 0;
    const expression: Expression =
      action === "drag" && !dizzy
        ? actionTime < 0.35 || dragSpeed > 900 ? "surprised" : "happy"
        : yawning
          ? "surprised"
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
        if (fidget?.kind === "shift") tiltTarget = Math.sin(fidgetP * Math.PI) * 4 * fidget.side;
        if (fidget?.kind === "hop") bobTarget -= Math.sin(fidgetP * Math.PI) * 3;
        break;
      case "sleep": {
        // Yawn and stretch tall, then sink down and breathe slowly.
        if (yawning) {
          squashTarget = -0.1 * Math.sin((actionTime / YAWN_SECONDS) * Math.PI) * amp;
          tiltTarget = -3 * amp;
          break;
        }
        const settle = clamp((actionTime - YAWN_SECONDS) / 1.6, 0, 1);
        bobTarget = 1.2 * settle;
        squashTarget = (0.06 + Math.sin(t * 1.1) * 0.05 * amp) * settle;
        if (t - this.lastZzz > 1.6) {
          this.lastZzz = t;
          this.spawn("zzz", 7, -12, 2.4);
        }
        break;
      }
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
        // Settled in, leaning toward the keys; each strike adds its own bounce.
        bobTarget = 0.35 + Math.sin(t * 2.4) * 0.15 * amp;
        break;
      case "scroll":
        bobTarget = clamp(this.scrollVelocity * 0.004, -3, 3) * amp;
        break;
      case "agent-work":
        switch (status) {
          case "thinking":
            // Slow ponder: head tilts side to side, breathing deepens.
            bobTarget = Math.sin(t * 1.3 * tempo) * 0.5 * amp;
            tiltTarget = (Math.sin(t * 0.8) * 4 + 2) * amp;
            break;
          case "reading":
            // Leans into the book, nods a little at each new line.
            bobTarget = 0.4 + Math.max(0, Math.sin((statusTime / READ_LINE_SECONDS) * Math.PI * 2)) * 0.25 * amp;
            tiltTarget = -1.5 * amp;
            break;
          case "searching":
            bobTarget = Math.sin(t * 2.2 * tempo) * 0.4 * amp;
            tiltTarget = glassOffset(statusTime).x * 0.9 * amp;
            break;
          case "compacting":
            squashTarget = (0.05 + Math.sin(t * 4 * tempo) * 0.04) * amp;
            break;
          case "delegating":
            bobTarget = Math.sin(t * 2.6 * tempo) * 0.6 * amp;
            tiltTarget = 2.5 * amp;
            break;
          default:
            // Writing and running: steady at the keys, livelier with effort.
            bobTarget = 0.3 + Math.sin(t * 2.2 * tempo) * (0.2 + profile.intensity * 0.3) * amp;
        }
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
      case "error": {
        // Flinch and shake it off, then droop: shoulders down, head low.
        const since = t - this.statusSince;
        const droop = clamp((since - 0.8) / 0.8, 0, 1);
        tiltTarget = Math.sin(t * 18) * 3 * amp * Math.max(0, 1 - since) - 3 * droop * amp;
        bobTarget = 1.3 * droop;
        squashTarget = 0.05 * droop + Math.sin(t * 1.4) * 0.025 * amp;
        if (!this.errorSweat && since > 0.3) {
          this.errorSweat = true;
          this.spawn("sweat", 9, -8, 1.2);
        }
        break;
      }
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

    // Legs: a foot taps while a command runs; feet stay planted otherwise.
    const waitingOnCommand = working && status === "running" && !agentTyping;
    this.legs.forEach((leg, i) => {
      let target = 0;
      if (waitingOnCommand && i === this.legs.length - 1) target = Math.max(0, Math.sin(t * 6 * tempo)) * 0.5 * amp;
      if (action === "drag") target = 0.5 + Math.sin(t * (10 + Math.min(dragSpeed, 1500) / 150) + i * 1.3) * 0.35 * amp;
      leg.target = target;
    });

    // Arms: wave on done, flail on needs-you, type on agent work.
    this.arms.forEach((arm, i) => {
      let target = 0;
      if (action === "cheer") target = 0.5 + Math.sin(t * 10 + i * Math.PI) * 0.5;
      else if (action === "done") {
        // Waves for a couple of seconds, then rests content.
        const wave = clamp(2.4 - (t - this.statusSince), 0, 1);
        target = (0.5 + Math.sin(t * 10 + i * Math.PI) * 0.5) * wave + 0.12 * (1 - wave);
      } else if (action === "sleep" && yawning) target = 0.85 * Math.sin((actionTime / YAWN_SECONDS) * Math.PI);
      else if (action === "stretch") target = 1.1;
      else if (action === "drink") target = i === 1 ? 0.9 : 0.2;
      else if (action === "needs-you") target = 0.9;
      else if (typing) {
        // Paws hover over the keys and drop the instant a key is struck. Set
        // directly (not sprung) so the strike shows on the very next frame.
        const hover = 0.42 * (rm ? 0.6 : 1);
        target = hover * (1 - this.press[i]!) - 0.2 * this.press[i]!;
        arm.value = target;
        arm.velocity = 0;
      } else if (working) target = holdFor(status, i, t, statusTime);
      else if (action === "drag") target = 0.75 + Math.sin(t * 7 + i * Math.PI) * 0.15 * amp;
      arm.target = target;
    });

    // Where the eyes look: at the keys, the screen, the book, or your cursor.
    const gaze = this.gazeFor(action, status, typing, agentTyping, statusTime, t, profile.glance, fidget);
    this.gazeX.target = gaze.x;
    this.gazeY.target = gaze.y;

    // Blink.
    if (t > this.nextBlinkAt) {
      this.blinkUntil = t + 0.12;
      this.nextBlinkAt = t + rand(2, 6);
    }
    this.eye.target = t < this.blinkUntil ? 0 : yawning ? 0.15 : 1;

    this.blush.target = action === "pat" ? 0.9 + this.patLevel * 0.1 : 0.8;
    const auraFor =
      action === "agent-work" || action === "type" ? profile.auraStrength : 0;
    this.aura.target = auraFor;

    // Sweat on max effort.
    if (action === "agent-work" && profile.sweat && t - this.lastSweat > 1.4) {
      this.lastSweat = t;
      this.spawn("sweat", 10, -6, 1);
    }

    for (const s of [this.bob, this.squash, this.tilt, this.eye, this.blush, this.aura, this.bell, ...this.legs, ...this.arms]) {
      stepSpring(s, dt);
    }
    stepSpring(this.gazeX, dt);
    stepSpring(this.gazeY, dt);

    this.particles = this.particles.filter((p) => t - p.born < p.life);

    const bustle =
      action === "agent-work" ? 0.25 + 0.75 * profile.intensity : action === "done" || action === "cheer" ? 0.8 : action === "sleep" ? 0.04 : action === "idle" ? 0.15 : 0.4;
    this.energy += (bustle - this.energy) * (1 - Math.exp(-dt * 2.2));
    this.flow += dt * (0.7 + 1.3 * this.energy);
    const friend =
      this.friend?.step(rm ? 0 : dt, t, {
        action,
        status: working || action === "needs-you" ? status : null,
        typing,
        pull: action === "drag" ? clamp(this.dragVX / 800, -1, 1) : 0,
        cursor: { x: this.lookX * CURSOR_UNITS, y: this.lookY * CURSOR_UNITS },
        cursorAge: t - this.lookMovedAt,
        energy: this.energy,
      }) ?? null;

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
      lookX: clamp(this.gazeX.value, -1, 1),
      lookY: clamp(this.gazeY.value, -1, 1),
      blush: this.blush.value,
      auraColor: profile.auraColor,
      auraStrength: Math.max(0, this.aura.value),
      speedLines,
      sweat: action === "agent-work" && profile.sweat,
      bell: this.bell.value,
      particles: this.particles,
      time: t,
      dragVX: this.dragVX,
      dragVY: this.dragVY,
      actionTime,
      typingRate,
      bored,
      reducedMotion: rm,
      typing,
      press: [this.press[0], this.press[1]],
      keys: this.keyGlow.slice(),
      strikes: this.strikes,
      statusTime,
      energy: this.energy,
      flow: this.flow,
      friend,
    };
  }

  /**
   * The agent types like a person: a steady beat at the effort's pace with a
   * little jitter, a short gap between words and a longer one between lines.
   */
  private agentKeys(t: number, perSecond: number): void {
    if (t < this.nextAgentKey) return;
    if (this.nextAgentKey === 0 || t - this.nextAgentKey > 1) this.nextAgentKey = t; // resync after a break
    this.strike(0.5);
    this.agentRun += 1;
    let gap = (1 / perSecond) * rand(0.7, 1.3);
    if (this.agentRun % 32 === 0) gap += rand(0.35, 0.6); // end of a line
    else if (this.agentRun % 6 === 0) gap += rand(0.08, 0.16); // end of a word
    this.nextAgentKey += gap;
  }

  private gazeFor(
    action: PetAction,
    status: AgentStatus,
    typing: boolean,
    agentTyping: boolean,
    statusTime: number,
    t: number,
    glance: number,
    fidget: PetEngine["fidget"],
  ): { x: number; y: number } {
    const atKeys = { x: (this.lastPaw === 0 ? -1 : 1) * 0.3, y: 0.75 };
    const atScreen = { x: 0.75, y: -0.8 };
    if (action === "type") return atKeys;
    if (action === "sleep") return { x: 0, y: 0.4 };
    if (action === "drag") return { x: 0, y: 0.7 }; // looks down at the ground
    if (action === "error") {
      // Shakes its head, then looks down at its feet.
      const since = t - this.statusSince;
      return since < 1.2 ? { x: Math.sin(since * 14) * 0.6 * (1 - since / 1.2), y: 0.2 } : { x: -0.2, y: 0.65 };
    }
    if (action === "done" && t - this.statusSince < 1.8) return { x: 0, y: -0.1 }; // looks at you, proud
    if (action === "idle" && fidget?.kind === "look") return { x: fidget.x, y: fidget.y };
    if (action !== "agent-work") return { x: this.lookX, y: this.lookY };
    switch (status) {
      case "writing": {
        // Mostly on the keys; glances up at the screen now and then.
        const period = 1 / glance;
        return statusTime % period > period - 0.55 ? atScreen : atKeys;
      }
      case "running":
        return agentTyping ? atKeys : atScreen;
      case "thinking": {
        // Up and to one side, drifting across every few seconds.
        const side = Math.sin(t * 0.55) > 0 ? 0.55 : -0.35;
        return { x: side, y: -0.9 };
      }
      case "reading": {
        // Left to right along a line, a quick sweep back, one line lower.
        const p = (statusTime % READ_LINE_SECONDS) / READ_LINE_SECONDS;
        const along = p < 0.85 ? p / 0.85 : 1 - (p - 0.85) / 0.15;
        const line = Math.floor(statusTime / READ_LINE_SECONDS) % 4;
        return { x: -0.65 + along * 1.3, y: 0.45 + line * 0.1 };
      }
      case "searching": {
        const g = glassOffset(statusTime);
        return { x: 0.45 + g.x / 6, y: -0.15 + g.y / 4 };
      }
      case "delegating":
        return { x: 0.8, y: -0.45 };
      case "compacting":
        return { x: 0.6, y: -0.6 };
      default:
        return typing ? atKeys : { x: this.lookX, y: this.lookY };
    }
  }

  // --------------------------------------------------------------- helpers

  /** Idle pets don't freeze: every few seconds they glance, shift or hop. */
  private idleFidget(t: number): void {
    if (this.fidget && t < this.fidget.until) return;
    this.fidget = null;
    if (t < this.nextFidgetAt) return;
    const kind = FIDGETS[Math.floor(Math.random() * FIDGETS.length)]!;
    // Only look around when the cursor isn't giving the eyes something to follow.
    if (kind === "look" && t - this.lookMovedAt < LOOK_AROUND_AFTER) {
      this.nextFidgetAt = t + rand(1, 2);
      return;
    }
    this.fidget = {
      kind,
      since: t,
      until: t + FIDGET_SECONDS[kind],
      x: rand(-0.8, 0.8),
      y: rand(-0.6, 0.3),
      side: Math.random() < 0.5 ? -1 : 1,
    };
    if (kind === "blink") {
      this.blinkUntil = t + 0.1;
      this.nextBlinkAt = t + 0.22;
    }
    if (kind === "hop") kick(this.squash, 3);
    this.nextFidgetAt = t + rand(4, 9);
  }

  private touch(): void {
    this.lastActivity = this.time;
    this.inputListeners.forEach((wake) => wake());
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

  /** The pet's own clock, seconds (what Pose.time shows). */
  get now(): number {
    return this.time;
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

/** Paw lift while the agent works without typing (holding a book, a glass...). */
function holdFor(status: AgentStatus, paw: number, t: number, statusTime: number): number {
  switch (status) {
    case "thinking":
      // Right paw up at the chin; the left rests.
      return paw === 1 ? 0.62 + Math.sin(t * 1.6) * 0.04 : 0.05;
    case "reading": {
      // Both paws hold the book; the right one lifts to turn each page.
      const turn = (statusTime % READ_PAGE_SECONDS) / READ_PAGE_SECONDS;
      const flip = turn > 0.88 ? Math.sin(((turn - 0.88) / 0.12) * Math.PI) * 0.35 : 0;
      return 0.36 + (paw === 1 ? flip : 0);
    }
    case "searching":
      return paw === 1 ? 0.58 : 0.08;
    case "delegating":
      // Sends a paper plane off every couple of seconds.
      return paw === 1 ? 0.25 + Math.max(0, Math.sin(statusTime * 3)) * 0.45 : 0.08;
    case "compacting":
      return 0.45 + Math.sin(t * 4) * 0.2;
    default:
      return 0.1;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function rand(lo: number, hi: number): number {
  return lo + Math.random() * (hi - lo);
}
