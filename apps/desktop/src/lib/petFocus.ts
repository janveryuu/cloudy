import type { PetKind } from "@cloudy/pet-rig";
import { focusFor, type AgentSnapshot, type PetFocus } from "./agents";
import { PET_AGENT } from "./settings";

const RANK: Record<string, number> = { "needs-you": 6, error: 5, done: 4 };

export const isBusy =(f: PetFocus) => f.status !== "idle" || f.workingCount > 0;

/** Focus for each agent-backed pet. Nova follows Gemini CLI or Antigravity. */
export function focusByKind(snapshot: AgentSnapshot): Record<"cloudy" | "puff" | "nova", PetFocus> {
  const gemini = [focusFor(snapshot, "gemini"), focusFor(snapshot, "antigravity")].find(isBusy) ?? focusFor(snapshot, "gemini");
  return { cloudy: focusFor(snapshot, "claude"), puff: focusFor(snapshot, "codex"), nova: gemini };
}

/** What the main pet should be reacting to. Mochi follows whichever agent most needs attention. */
export function mainPetFocus(snapshot: AgentSnapshot, mainKind: PetKind): PetFocus {
  const byKind = focusByKind(snapshot);
  const score = (f: PetFocus) => RANK[f.status] ?? (f.workingCount > 0 ? 3 : 1);
  if (PET_AGENT[mainKind] === null) return Object.values(byKind).sort((a, b) => score(b) - score(a))[0]!;
  return byKind[mainKind as "cloudy" | "puff" | "nova"];
}
