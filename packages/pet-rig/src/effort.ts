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
  /** Number of energy orbs circling the pet. */
  orbs: number;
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
    orbs: 1,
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
    auraStrength: 0.18,
    orbs: 1,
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
    auraStrength: 0.38,
    orbs: 2,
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
    auraStrength: 0.5,
    orbs: 3,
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
    auraStrength: 0.65,
    orbs: 4,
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
