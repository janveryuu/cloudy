import { anchorsOf, lookFor, type PetKind } from "@cloudy/pet-rig";
import type { AgentSnapshot, PetFocus } from "./agents";
import { focusByKind, isBusy, mainPetFocus } from "./petFocus";
import { PET_AGENT } from "./settings";

/** Who is out on the desktop and what they follow. Shared by the page and the native pet. */
export interface Roster {
  /** What the main pet acts out. */
  focus: PetFocus;
  /** Other agents' small pets, while they have something going on. */
  companions: { kind: PetKind; focus: PetFocus }[];
}

export function rosterOf(snap: AgentSnapshot, main: PetKind): Roster {
  const byKind = focusByKind(snap);
  const others = PET_AGENT[main] === null ? [] : (["cloudy", "puff", "nova"] as const).filter((k) => k !== main && isBusy(byKind[k]));
  return { focus: mainPetFocus(snap, main), companions: others.map((kind) => ({ kind, focus: byKind[kind] })) };
}

/** The pet's drawing box in pet units. */
export const PET_BOX = { x: -26, y: -30, w: 52, h: 46 };

/** Grab area round the pet's sprite, in pet units (with room for its float and bounce). */
export function bodyOf(kind: PetKind, classic: string) {
  const b = anchorsOf(lookFor(kind, classic)).box;
  return { x0: b.x - 1, x1: b.x + b.w + 1, y0: b.y - 3, y1: b.y + b.h + 1 };
}
