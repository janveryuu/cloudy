/** Springs and fades, the same numbers as the page's. */

export interface SpringSetup {
  stiffness: number;
  damping: number;
  mass: number;
}

/** A value that swings to where it is going, whenever that changes. */
export class Spring {
  private v = 0;
  constructor(
    public x: number,
    public to = x,
  ) {}

  get still(): boolean {
    return this.x === this.to;
  }

  snap(to = this.to): void {
    this.x = this.to = to;
    this.v = 0;
  }

  step(seconds: number, { stiffness, damping, mass }: SpringSetup): void {
    // Small steps stay exact and stable, however late the frame is.
    for (let left = Math.min(seconds, 0.25); left > 1e-6; left -= 0.002) {
      const dt = Math.min(left, 0.002);
      this.v += ((stiffness * (this.to - this.x) - damping * this.v) / mass) * dt;
      this.x += this.v * dt;
    }
    if (Math.abs(this.to - this.x) < 0.04 && Math.abs(this.v) < 1.5) this.snap();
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
