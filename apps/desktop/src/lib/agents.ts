import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AgentStatus, Effort } from "@cloudy/pet-rig";

export type AgentId = "claude" | "codex" | "gemini" | "antigravity";

export interface AgentSession {
  agent: AgentId;
  id: string;
  project: string | null;
  status: AgentStatus;
  effort: Effort | null;
  model: string | null;
  tokens: number;
  lastTool: string | null;
  /** UTC ms */
  startedAt: number;
  updatedAt: number;
}

export interface PetFocus {
  agent: AgentId;
  status: AgentStatus;
  effort: Effort;
  sessionId: string | null;
  project: string | null;
  workingCount: number;
}

export interface UsageWindow {
  usedPercent: number;
  windowMinutes: number | null;
  /** Unix seconds */
  resetsAt: number | null;
}

export interface UsageLimits {
  agent: AgentId;
  session: UsageWindow | null;
  weekly: UsageWindow | null;
  plan: string | null;
  capturedAt: number;
}

export interface AgentSnapshot {
  sessions: AgentSession[];
  focus: PetFocus[];
  usage: UsageLimits[];
}

export interface HookStatus {
  agent: AgentId;
  available: boolean;
  installed: boolean;
  error: string | null;
  /** Last real hook event this run, ms since epoch (0 = none yet). */
  lastSignal: number;
}

const EMPTY: AgentSnapshot = { sessions: [], focus: [], usage: [] };

export const isTauri = () => "__TAURI_INTERNALS__" in window;

/** Live agent snapshot pushed by the Rust core. Empty outside the desktop app. */
export function useAgentSnapshot(): AgentSnapshot {
  const [snap, setSnap] = useState<AgentSnapshot>(EMPTY);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<AgentSnapshot>("agents_snapshot")
      .then((s) => alive && setSnap(s))
      .catch(() => undefined);
    const un = listen<AgentSnapshot>("agent://snapshot", ({ payload }) => setSnap(payload));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);
  return snap;
}

export function focusFor(snap: AgentSnapshot, agent: AgentId): PetFocus {
  return (
    snap.focus.find((f) => f.agent === agent) ?? {
      agent,
      status: "idle",
      effort: "medium",
      sessionId: null,
      project: null,
      workingCount: 0,
    }
  );
}

/** "2h 12m" style countdown to a unix-seconds reset time. */
export function resetsIn(resetsAt: number | null, now = Date.now()): string | null {
  if (!resetsAt) return null;
  const mins = Math.max(0, Math.round((resetsAt * 1000 - now) / 60_000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export const AGENT_LABEL: Record<AgentId, string> = {
  claude: "Claude",
  codex: "Codex",
  gemini: "Gemini",
  antigravity: "Antigravity",
};
