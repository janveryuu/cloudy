export type PetKind = "cloudy" | "puff" | "nova" | "mochi";

export type Agent = "claude" | "codex" | "gemini" | "antigravity";

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORT_LEVELS)[number];

/** Live state of an agent session, normalised across all agents. */
export type AgentStatus =
  | "idle"
  | "thinking"
  | "reading"
  | "searching"
  | "running"
  | "writing"
  | "delegating"
  | "compacting"
  | "needs-you"
  | "done"
  | "error";

export type Expression =
  | "neutral"
  | "happy"
  | "joy"
  | "surprised"
  | "focused"
  | "fierce"
  | "sleepy"
  | "dizzy"
  | "melt"
  | "sad";

/** What the pet is doing this frame, chosen by the brain. */
export type PetAction =
  | "idle"
  | "sleep"
  | "drag"
  | "pat"
  | "type"
  | "scroll"
  | "agent-work"
  | "needs-you"
  | "done"
  | "error"
  | "drink"
  | "stretch"
  | "cheer";

/** One-off performances triggered by reminders, level-ups and rewards. */
export type Performance = "drink" | "stretch" | "cheer";

export interface PetInputs {
  /** Seconds since the last key or pointer activity. */
  idleSeconds: number;
  dragging: boolean;
  /** 0..1 how pleased the pet is from recent strokes; decays over time. */
  patLevel: number;
  /** Keys per second, smoothed. */
  typingRate: number;
  /** Signed scroll velocity, smoothed. Negative = up. */
  scrollVelocity: number;
  agentStatus: AgentStatus;
  effort: Effort;
  reducedMotion: boolean;
}
