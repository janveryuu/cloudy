import { friendFor, slotOf } from "../Accessories";
import type { PetEngine, Pose } from "../engine";
import { gapFor } from "../frameGap";
import { frameBudget } from "../loops";
import { PetScene, frameOf, petLabel, type SceneProps } from "../PetScene";
import type { PetAction } from "../types";
import { paintScene } from "./painter";

/** Room around the pet's box for hats, auras and particles that spill over. */
const BLEED = { x: 0.2, top: 0.14, bottom: 0.06 };

export type PlayScene = Omit<SceneProps, "pose" | "uid" | "prev">;

/** The pet's box at a drawn width, and the spill-over room round it. */
export function petBox(width: number, portrait = false) {
  const height = portrait ? width : (width * 46) / 52;
  return { width, height, pad: portrait ? { x: 0, top: 0, bottom: 0 } : { x: width * BLEED.x, top: height * BLEED.top, bottom: height * BLEED.bottom } };
}

/**
 * One animated pet: moves its engine along with the clock and draws it on any
 * canvas. A page (PetCanvas) and the desktop core's native window both use it.
 */
export class PetPlay {
  private pose: Pose;
  private now: PetAction;
  private prev: PetAction | null = null;
  private shown: SceneProps["reaction"] = null;
  private last = 0;
  private lastDraw = 0;

  constructor(
    readonly engine: PetEngine,
    private readonly uid: string,
    public scene: PlayScene,
  ) {
    engine.setFriend(friendFor(scene));
    this.pose = engine.tick(0);
    this.now = this.pose.action;
  }

  /** The clock (re)starts here, after a pause. */
  start(now: number): void {
    this.last = now;
    this.lastDraw = 0;
  }

  /** Moves on to `now` (ms). `due`: draw this frame; `gap`: how long to leave between frames. */
  step(now: number, input: boolean): { due: boolean; gap: number } {
    const { engine, scene: s } = this;
    engine.setFriend(friendFor(s));
    if (s.reaction !== this.shown) {
      this.shown = s.reaction;
      if (this.shown && slotOf(this.shown.id) === "friend") engine.friendShow();
    }
    // A slower idle cadence must not slow simulation time. Small steps
    // keep the springs stable after a long sleep or a delayed frame.
    let elapsed = Math.min(0.3, Math.max(0, now - this.last) / 1000);
    while (elapsed > 0.05) {
      engine.tick(0.05);
      elapsed -= 0.05;
    }
    this.pose = engine.tick(elapsed);
    this.last = now;
    // A resting pet looks the same at a lower rate; a key strike draws at once.
    const gap = gapFor(this.pose, frameBudget(), !!this.pose.friend || !!s.equipped?.some((id) => slotOf(id) === "aura"));
    const due = engine.takeUrgent() || input || now - this.lastDraw >= gap;
    if (due) this.lastDraw = now;
    return { due, gap };
  }

  /** When the last frame was drawn (ms). */
  get drawnAt(): number {
    return this.lastDraw;
  }

  /** Draws the pet `width` pixels wide with its box's corner at (x, y). */
  draw(ctx: CanvasRenderingContext2D, width: number, x: number, y: number, portrait = false): void {
    const { pose, scene: s } = this;
    if (this.now !== pose.action) [this.prev, this.now] = [this.now, pose.action];
    const [vx, vy, vw] = frameOf(s, portrait);
    const k = width / vw;
    ctx.setTransform(k, 0, 0, k, x - vx * k, y - vy * k);
    paintScene(ctx, PetScene({ ...s, pose, uid: this.uid, prev: this.prev }), { t: pose.time, scale: k, reducedMotion: pose.reducedMotion });
  }

  label(title?: string): string {
    return petLabel(this.scene, this.pose, title);
  }
}
