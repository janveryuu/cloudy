import { bodyFrame, type PetLook } from "@cloudy/pet-rig";

/**
 * Where a pet's drawing box may sit so its visible body stays inside the
 * stage. The box has empty headroom, so its top may be negative.
 */
export function dragLimits(look: PetLook, box: { w: number; h: number }, stage: { w: number; h: number }) {
  const f = bodyFrame(look);
  return {
    minX: -f.x0 * box.w,
    maxX: stage.w - f.x1 * box.w,
    minY: -f.y0 * box.h,
    maxY: stage.h - f.y1 * box.h,
  };
}
