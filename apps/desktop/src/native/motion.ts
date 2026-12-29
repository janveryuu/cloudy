/** Springs and fades, the same numbers as the page's. */

export interface SpringSetup {
  stiffness: number;
  damping: number;
  mass?: number;
}

/** A value that swings to where it is going, whenever that changes. */
export class Spring {
  private v = 0;
  constructor(
    public x: number,
    public to = x,
    /** Closer than this and slower than this is there. For numbers around 1, much less than for lengths. */
    private readonly near = 0.04,
    private readonly slow = 1.5,
  ) {}

  get still(): boolean {
    return this.x === this.to;
  }

  snap(to = this.to): void {
    this.x = this.to = to;
    this.v = 0;
  }

  step(seconds: number, { stiffness, damping, mass = 1 }: SpringSetup): void {
    // Small steps stay exact and stable, however late the frame is.
    for (let left = Math.min(seconds, 0.25); left > 1e-6; left -= 0.002) {
      const dt = Math.min(left, 0.002);
      this.v += ((stiffness * (this.to - this.x) - damping * this.v) / mass) * dt;
      this.x += this.v * dt;
    }
    if (Math.abs(this.to - this.x) < this.near && Math.abs(this.v) < this.slow) this.snap();
  }
}

/** How far a spring from 0 to 1 has come after `ms`. */
export function sprung(ms: number, stiffness: number, damping: number, mass = 1): number {
  if (ms <= 0) return 0;
  const t = ms / 1000;
  const w = Math.sqrt(stiffness / mass);
  const z = damping / (2 * Math.sqrt(stiffness * mass));
  if (z >= 1) return 1 - Math.exp(-w * t) * (1 + w * t);
  const d = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(d * t) + ((z * w) / d) * Math.sin(d * t));
}

/** 0 to 1 over `length` ms, slowing down towards the end. */
export function eased(ms: number, length: number): number {
  const k = Math.max(0, Math.min(1, ms / length));
  return 1 - (1 - k) ** 3;
}

/** CSS's cubic-bezier(x1, y1, x2, y2). */
export function bezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 20; i++) {
      const s = (lo + hi) / 2;
      if (at(x1, x2, s) < t) lo = s;
      else hi = s;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}
