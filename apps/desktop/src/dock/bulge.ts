/** The liquid bulge under the cursor: where it may be, and when it rises. */

/** Corner radius of the bar. */
export const BAR_RADIUS = 24;
export const BUMP_HALF_W = 48;
export const BUMP_LIFT = 9;
/** How it follows the cursor, and how it rises. */
export const FOLLOW = { stiffness: 420, damping: 36 };
export const RISE = { stiffness: 260, damping: 30 };
/** One dock colour fades into the next this fast. */
export const THEME_FADE_MS = 300;

interface Bar {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Keep the bulge over the straight top edge so it never spills past the rounded ends. */
export function clampBump(x: number, { x0, x1 }: Bar): number {
  const inset = BAR_RADIUS + BUMP_HALF_W * 0.9;
  return x1 - x0 > inset * 2 ? Math.min(Math.max(x, x0 + inset), x1 - inset) : (x0 + x1) / 2;
}

/** The cursor is close enough to raise it. */
export function overBar(c: { x: number; y: number }, s: Bar): boolean {
  return c.x >= s.x0 - 6 && c.x <= s.x1 + 6 && c.y >= s.y0 - 22 && c.y <= s.y1 + 10;
}
