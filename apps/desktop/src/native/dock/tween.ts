import { EASE } from "./ink";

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
    const k = t.ms > 0 ? EASE((now - t.at) / t.ms) : 1;
    return t.from + (t.to - t.from) * k;
  }

  /** Something is still on its way. */
  busy(now: number): boolean {
    for (const t of this.all.values()) if (now - t.at < t.ms) return true;
    return false;
  }

  forget(id: string): void {
    this.all.delete(id);
  }
}
