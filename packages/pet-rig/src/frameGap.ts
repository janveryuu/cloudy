import type { Pose } from "./engine";
import type { FrameBudget } from "./loops";
import type { PetAction } from "./types";

const INTERACTIVE = new Set<PetAction>(["drag", "pat", "done", "cheer"]);

/** How long to wait between redraws for this pose. */
/** `lively`: something round the pet is moving, such as a friend or an aura. */
export function gapFor(pose: Pose, b: FrameBudget, lively = false): number {
  if (INTERACTIVE.has(pose.action)) return b.activeMs;
  // Every key strike draws at once by itself; in between, paws and keys only ease back.
  if (pose.action === "type") return Math.max(b.activeMs, Math.min(33, b.workMs));
  // Sparks and dust drift slowly: the working rate keeps them smooth.
  if (pose.particles.length > 0) return Math.min(b.workMs, b.calmMs);
  if (pose.action === "sleep") return b.sleepMs;
  if (pose.action === "idle") return lively ? Math.min(b.workMs, b.calmMs) : b.calmMs;
  return b.workMs;
}
