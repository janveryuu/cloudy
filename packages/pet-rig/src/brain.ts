import type { AgentStatus, Expression, PetAction, PetInputs } from "./types";

export const SLEEP_AFTER_SECONDS = 90;
export const TYPING_THRESHOLD = 0.4;
export const SCROLL_THRESHOLD = 120;

const WORKING: ReadonlySet<AgentStatus> = new Set([
  "thinking",
  "reading",
  "searching",
  "running",
  "writing",
  "delegating",
  "compacting",
]);

export function isWorking(status: AgentStatus): boolean {
  return WORKING.has(status);
}

/**
 * Pick the pet's action. Priority, highest first:
 * direct interaction > agent alert > user activity > agent working > rest.
 */
export function chooseAction(input: PetInputs): PetAction {
  if (input.dragging) return "drag";
  if (input.patLevel > 0.15) return "pat";
  if (input.agentStatus === "needs-you") return "needs-you";
  if (input.agentStatus === "done") return "done";
  if (input.agentStatus === "error") return "error";
  if (input.typingRate > TYPING_THRESHOLD) return "type";
  if (Math.abs(input.scrollVelocity) > SCROLL_THRESHOLD) return "scroll";
  if (isWorking(input.agentStatus)) return "agent-work";
  if (input.idleSeconds > SLEEP_AFTER_SECONDS) return "sleep";
  return "idle";
}

export function chooseExpression(
  action: PetAction,
  input: Pick<PetInputs, "effort" | "typingRate" | "patLevel">,
  dizzy: boolean,
): Expression {
  if (dizzy) return "dizzy";
  switch (action) {
    case "drag":
      return "surprised";
    case "pat":
      return input.patLevel > 0.75 ? "melt" : "happy";
    case "needs-you":
      return "surprised";
    case "done":
      return "joy";
    case "error":
      return "surprised";
    case "sleep":
      return "sleepy";
    case "type":
      // Fast typing reads as concentration, easy typing as content.
      return input.typingRate > 6 ? "focused" : "happy";
    case "agent-work":
      if (input.effort === "max") return "fierce";
      if (input.effort === "high" || input.effort === "xhigh") return "focused";
      return "neutral";
    default:
      return "neutral";
  }
}
