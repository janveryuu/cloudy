import { bezier } from "../motion";

/** dock.css: every colour changes at this pace, and most things move along this curve. */
export const COLOR_MS = 280;
export const EASE = bezier(0.22, 1, 0.36, 1);

/** Numbers that glide to where they are told, as CSS transitions do. */
export class Tweens {
  private readonly all = new Map<string, { from: number; to: number; at: number; ms: number }>();

  /** The number called `id` on its way to `to`. The first time it is there at once. */
  go(id: string, to: number, now: number, ms: number): number {
    const t = this.all.get(id);
    if (!t) this.all.set(id, { from: to, to, at: -1e9, ms });
    else if (t.to !== to) Object.assign(t, { from: this.read(id, now), to, at: now, ms });
    return this.read(id, now);
  }

  read(id: string, now: number): number {
    const t = this.all.get(id);
    if (!t) return 0;
    const k = (now - t.at) / t.ms;
    if (!(k < 1)) return t.to;
    return t.from + (t.to - t.from) * EASE(k);
  }
}
