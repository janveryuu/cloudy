import type { Effort } from "./types";

/**
 * How a reasoning-effort level changes the pet. Every field is continuous so
 * the rig can blend between levels instead of snapping.
 */
export interface EffortProfile {
  /** 0..1 master intensity. */
  intensity: number;
  /** Animation speed multiplier. */
  tempo: number;
  /** Aura colour (CSS colour) and its opacity. */
  auraColor: string;
  auraStrength: number;
  /** How fast the pet types when its agent writes code, keys per second. */
  keysPerSecond: number;
  /** How often its eyes flick between keyboard and screen, per second. */
  glance: number;
  /** Brow angle in degrees; positive = determined. */
  brow: number;
  /** Tiny positional shake amplitude in viewBox units. */
  shake: number;
  sweat: boolean;
  speedLines: boolean;
  label: string;
}

export const EFFORT_PROFILES: Record<Effort, EffortProfile> = {
  low: {
    intensity: 0.1,
    tempo: 0.6,
    auraColor: "#3fbf8f",
    auraStrength: 0,
    keysPerSecond: 3.5,
    glance: 0.25,
    brow: 0,
    shake: 0,
    sweat: false,
    speedLines: false,
    label: "Low",
  },
  medium: {
    intensity: 0.35,
    tempo: 1,
    auraColor: "#3d8bff",
    auraStrength: 0.12,
    keysPerSecond: 5.5,
    glance: 0.35,
    brow: 0,
    shake: 0,
    sweat: false,
    speedLines: false,
    label: "Medium",
  },
  high: {
    intensity: 0.6,
    tempo: 1.3,
    auraColor: "#8a5cff",
    auraStrength: 0.24,
    keysPerSecond: 7.5,
    glance: 0.45,
    brow: 10,
    shake: 0,
    sweat: false,
    speedLines: false,
    label: "High",
  },
  xhigh: {
    intensity: 0.8,
    tempo: 1.6,
    auraColor: "#ff9a2e",
    auraStrength: 0.32,
    keysPerSecond: 9.5,
    glance: 0.6,
    brow: 16,
    shake: 0.08,
    sweat: false,
    speedLines: true,
    label: "Extra high",
  },
  max: {
    intensity: 1,
    tempo: 2,
    auraColor: "#ff4d5e",
    auraStrength: 0.42,
    keysPerSecond: 12,
    glance: 0.8,
    brow: 22,
    shake: 0.18,
    sweat: true,
    speedLines: true,
    label: "Max",
  },
};

export function effortProfile(effort: Effort): EffortProfile {
  return EFFORT_PROFILES[effort];
}
