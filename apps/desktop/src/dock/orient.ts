/**
 * The dock is always laid out as a horizontal bar sitting on the bottom of a
 * "logical" frame. On a left or right screen edge that frame is turned onto
 * its side with one CSS matrix, so layout, shape, bulge and magnification
 * share one code path. These helpers convert between the logical frame and
 * the real (physical) window, both in CSS px.
 *
 * - left: logical bottom faces the left screen edge, logical start is at the top;
 * - right: logical bottom faces the right screen edge, logical start is at the top.
 */

export type Side = "bottom" | "left" | "right";

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function sideOf(v: string | undefined): Side {
  return v === "left" || v === "right" ? v : "bottom";
}

/** Logical frame size for a physical window of `w`×`h`. */
export function logicalSize(side: Side, w: number, h: number): [number, number] {
  return side === "bottom" ? [w, h] : [h, w];
}

/** Logical point → physical. `lh` is the logical frame height. */
export function toPhys(side: Side, lh: number, x: number, y: number): [number, number] {
  if (side === "left") return [lh - y, x];
  if (side === "right") return [y, x];
  return [x, y];
}

/** Physical point → logical. */
export function toLogical(side: Side, lh: number, x: number, y: number): [number, number] {
  if (side === "left") return [y, lh - x];
  if (side === "right") return [y, x];
  return [x, y];
}

export function boxToPhys(side: Side, lh: number, b: Box): Box {
  const [ax, ay] = toPhys(side, lh, b.x0, b.y0);
  const [bx, by] = toPhys(side, lh, b.x1, b.y1);
  return { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
}

/** CSS transform (origin 0 0) that turns the logical frame into the window. */
export function frameTransform(side: Side, lh: number): string {
  if (side === "left") return `matrix(0, 1, -1, 0, ${lh}, 0)`;
  if (side === "right") return "matrix(0, 1, 1, 0, 0, 0)";
  return "none";
}

/** Undoes the frame's turn for things that must stay upright (icons, the pet). */
export function uprightTransform(side: Side): string {
  if (side === "left") return "rotate(-90deg)";
  if (side === "right") return "matrix(0, 1, 1, 0, 0, 0)";
  return "none";
}

/** Shader id for the side (see LiquidShape): 0 bottom, 1 left, 2 right. */
export function sideId(side: Side): number {
  return side === "left" ? 1 : side === "right" ? 2 : 0;
}

/** Element's layout box relative to `stage`, ignoring CSS transforms. */
export function layoutBox(el: HTMLElement, stage: HTMLElement | null): Box {
  let x = 0;
  let y = 0;
  let n: HTMLElement | null = el;
  while (n && n !== stage) {
    x += n.offsetLeft;
    y += n.offsetTop;
    n = n.offsetParent as HTMLElement | null;
  }
  return { x0: x, y0: y, x1: x + el.offsetWidth, y1: y + el.offsetHeight };
}
