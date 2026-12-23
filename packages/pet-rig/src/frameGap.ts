import type { Pose } from "./engine";
import type { FrameBudget } from "./loops";
import type { PetAction } from "./types";

const INTERACTIVE = new Set<PetAction>(["drag", "pat", "done", "cheer", "type"]);

/** How long to wait between redraws for this pose. */
export function gapFor(pose: Pose, b: FrameBudget): number {
  if (INTERACTIVE.has(pose.action)) return b.activeMs;
  // Sparks and dust drift slowly: the working rate keeps them smooth.
  if (pose.particles.length > 0) return Math.min(b.workMs, b.calmMs);
  if (pose.action === "sleep") return b.sleepMs;
  if (pose.action === "idle") return b.calmMs;
  return b.workMs;
}
