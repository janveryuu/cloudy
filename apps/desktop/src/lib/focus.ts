import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "./agents";

export type FocusPhase = "work" | "short-break" | "long-break";
export type FocusMode = "pomodoro" | "zen";

export interface FocusState {
  mode: FocusMode;
  phase: FocusPhase;
  running: boolean;
  endsAt: number | null;
  remainingMs: number;
  completedWork: number;
  lengths: { workMin: number; shortMin: number; longMin: number; sessionsBeforeLong: number };
}

export type FocusCommand =
  | { type: "start" }
  | { type: "pause" }
  | { type: "reset" }
  | { type: "skip" }
  | { type: "select"; phase: FocusPhase }
  | { type: "adjust"; phase: FocusPhase; delta: number }
  | { type: "mode"; mode: FocusMode };

const FALLBACK: FocusState = {
  mode: "pomodoro",
  phase: "work",
  running: false,
  endsAt: null,
  remainingMs: 25 * 60_000,
  completedWork: 0,
  lengths: { workMin: 25, shortMin: 5, longMin: 15, sessionsBeforeLong: 4 },
};

/** Focus timer state from the core, plus a command sender. */
export function useFocus() {
  const [state, setState] = useState<FocusState>(FALLBACK);

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<FocusState>("focus_state")
      .then((s) => alive && setState(s))
      .catch(() => undefined);
    const un = listen<FocusState>("focus://state", ({ payload }) => setState(payload));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);

  const send = useCallback((command: FocusCommand) => {
    if (!isTauri()) return;
    invoke<FocusState>("focus_command", { command })
      .then(setState)
      .catch(() => undefined);
  }, []);

  return [state, send] as const;
}

/** Remaining ms, ticking locally between core updates. */
export function useRemaining(state: FocusState): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!state.running) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [state.running]);
  if (state.running && state.endsAt) return Math.max(0, state.endsAt - now);
  return state.remainingMs;
}

export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export const PHASE_LABEL: Record<FocusPhase, string> = {
  work: "Focus",
  "short-break": "Short break",
  "long-break": "Long break",
};
