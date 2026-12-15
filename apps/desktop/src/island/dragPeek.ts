/**
 * Notice something being dragged from elsewhere toward the island, so the
 * shelf can open as a drop target before the cursor reaches it.
 */
export interface PeekState {
  down: boolean;
  at: number;
  x: number;
  y: number;
  /** The press began on the island itself (moving the island, not a file). */
  inside: boolean;
  peeking: boolean;
}

export const PEEK_IDLE: PeekState = { down: false, at: 0, x: 0, y: 0, inside: false, peeking: false };

/** What the island should do after a cursor sample. */
export type PeekAction = "open" | "end" | null;

/**
 * One cursor sample (window CSS px, island centred at `centerX`): open once
 * the button has been held 180 ms, moved 40 px, and is near the top centre.
 */
export function peekStep(s: PeekState, p: { x: number; y: number; inside: boolean; down?: boolean }, now: number, centerX: number, blocked = false): [PeekState, PeekAction] {
  const down = !!p.down;
  let next: PeekState = { ...s, down };
  if (down && !s.down) next = { ...next, at: now, x: p.x, y: p.y, inside: p.inside, peeking: false };
  if (down && !next.inside && !next.peeking && !blocked) {
    const moved = Math.hypot(p.x - next.x, p.y - next.y) > 40;
    const held = now - next.at > 180;
    const nearTop = p.y < 150 && Math.abs(p.x - centerX) < 300;
    if (moved && held && nearTop) return [{ ...next, peeking: true }, "open"];
  }
  if (!down && s.peeking) return [{ ...next, peeking: false }, "end"];
  return [next, null];
}
