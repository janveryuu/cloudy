/**
 * Damped spring integrator used by every animated pet parameter.
 * Semi-implicit Euler with sub-stepping keeps it stable at low frame rates
 * (the pet window may drop to 30 fps when the machine is busy).
 */
export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass?: number;
}

export interface Spring {
  value: number;
  velocity: number;
  target: number;
  config: SpringConfig;
}

export const SPRINGS = {
  /** Soft, slow: breathing, aura, colour blends. */
  gentle: { stiffness: 60, damping: 14 },
  /** Default body motion. */
  body: { stiffness: 220, damping: 18 },
  /** Bouncy squash and stretch on impacts. */
  boing: { stiffness: 420, damping: 11 },
  /** Fast and settled: eyes, small features. */
  snappy: { stiffness: 600, damping: 40 },
} as const satisfies Record<string, SpringConfig>;

export function createSpring(value: number, config: SpringConfig): Spring {
  return { value, velocity: 0, target: value, config };
}

const MAX_STEP = 1 / 120;

/** Advance a spring by dt seconds. Mutates and returns the spring. */
export function stepSpring(spring: Spring, dt: number): Spring {
  const mass = spring.config.mass ?? 1;
  let remaining = Math.min(dt, 0.1);
  while (remaining > 0) {
    const h = Math.min(remaining, MAX_STEP);
    const force =
      -spring.config.stiffness * (spring.value - spring.target) -
      spring.config.damping * spring.velocity;
    spring.velocity += (force / mass) * h;
    spring.value += spring.velocity * h;
    remaining -= h;
  }
  return spring;
}

/** Add an instantaneous kick (used for taps, landings, pats). */
export function kick(spring: Spring, impulse: number): Spring {
  spring.velocity += impulse;
  return spring;
}

export function isSettled(spring: Spring, epsilon = 0.001): boolean {
  return (
    Math.abs(spring.value - spring.target) < epsilon &&
    Math.abs(spring.velocity) < epsilon
  );
}
