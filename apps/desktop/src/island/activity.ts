import { AGENT_LABEL, type AgentSession, type AgentSnapshot, type PetFocus } from "../lib/agents";
import type { FocusState } from "../lib/focus";
import type { MediaState } from "../lib/media";
import type { Popup } from "./popups";

/** What the resting island says. Shared by the page and the native island. */

export type Activity =
  | { kind: "popup"; popup: Popup }
  | { kind: "needs-you"; focus: PetFocus }
  | { kind: "focus"; state: FocusState }
  | { kind: "working"; focus: PetFocus; session: AgentSession | null }
  | { kind: "done"; focus: PetFocus; session: AgentSession | null }
  | { kind: "music"; media: MediaState }
  | { kind: "none" };

/** What the collapsed pill shows, most urgent first. An urgent popup (volume HUD, mic) beats everything. */
export function pickActivity(snapshot: AgentSnapshot, focus: FocusState, media: MediaState, popup: Popup | null = null): Activity {
  if (popup && popup.priority === 2) return { kind: "popup", popup };
  const session = (f: PetFocus) => snapshot.sessions.find((s) => s.id === f.sessionId && s.agent === f.agent) ?? null;
  const needs = snapshot.focus.find((f) => f.status === "needs-you");
  if (needs) return { kind: "needs-you", focus: needs };
  if (popup) return { kind: "popup", popup };
  if (focus.running) return { kind: "focus", state: focus };
  const done = snapshot.focus.find((f) => f.status === "done");
  if (done) return { kind: "done", focus: done, session: session(done) };
  const working = snapshot.focus.find((f) => f.workingCount > 0);
  if (working) return { kind: "working", focus: working, session: session(working) };
  if (media.available && media.playing && media.title) return { kind: "music", media };
  return { kind: "none" };
}

/** Agent tool name → what the user sees ("Edit" → "Editing"). */
export function stepLabel(tool: string | null | undefined): string {
  const t = (tool ?? "").toLowerCase();
  if (!t) return "Thinking";
  if (/(edit|write|patch|apply|replace)/.test(t)) return "Editing";
  if (/(bash|shell|exec|command|run|powershell|terminal)/.test(t)) return "Running a command";
  if (/(read|view|open|cat)/.test(t)) return "Reading";
  if (/(grep|glob|search|find|ls|list)/.test(t)) return "Searching";
  if (/(web|fetch|browse|url)/.test(t)) return "Browsing";
  if (/(task|agent|delegate|spawn)/.test(t)) return "Delegating";
  if (/(todo|plan)/.test(t)) return "Planning";
  return "Working";
}

/** Short elapsed time: "42s", "4m", "1h 05m". */
export function shortElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

// When each session started its current run of work (UTC ms), kept across pill re-mounts.
const workStart = new Map<string, number>();
const workEnd = new Map<string, number>();

/** How long the current run of work has taken (or took, once finished). Null: never seen working. */
export function workedFor(key: string, working: boolean, now = Date.now()): number | null {
  // A new run after a finished one starts the clock again.
  if (working && (!workStart.has(key) || workEnd.has(key))) {
    workStart.set(key, now);
    workEnd.delete(key);
  }
  if (!working && workStart.has(key) && !workEnd.has(key)) workEnd.set(key, now);
  const start = workStart.get(key);
  return start === undefined ? null : (workEnd.get(key) ?? now) - start;
}

export const workKey = (f: PetFocus) => `${f.agent}:${f.sessionId ?? ""}`;
export const projectName = (f: PetFocus) => f.project ?? AGENT_LABEL[f.agent];
