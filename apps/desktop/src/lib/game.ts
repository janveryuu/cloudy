import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "./agents";

export interface Quest {
  id: string;
  label: string;
  progress: number;
  goal: number;
  claimed: boolean;
}

export interface GameState {
  level: number;
  xpIntoLevel: number;
  xpForLevel: number;
  xpTotal: number;
  coins: number;
  streakDays: number;
  streakBonusPct: number;
  todayXp: number;
  quests: Quest[];
}

export function useGame(): GameState | null {
  const [state, setState] = useState<GameState | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<GameState>("game_state")
      .then((s) => alive && setState(s))
      .catch(() => undefined);
    const un = listen<GameState>("game://state", ({ payload }) => setState(payload));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);
  return state;
}
