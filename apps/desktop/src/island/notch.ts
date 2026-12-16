/** Shape of the island while it sits in the notch. */

/** Bottom corner radius of the notch: soft and deep, like a real cut-out, never a pill. */
export function notchBottom(h: number, open: boolean, hidden: boolean): number {
  if (hidden) return 5;
  if (open) return 30;
  return Math.round(Math.min(16, h * 0.42));
}

/** Size of the concave shoulders where the notch meets the top edge. */
export function shoulderRadius(h: number, open: boolean, hidden: boolean): number {
  if (hidden) return 4;
  if (open) return 16;
  return Math.round(Math.min(12, Math.max(8, h * 0.3)));
}
