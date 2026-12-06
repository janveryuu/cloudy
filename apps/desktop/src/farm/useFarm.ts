import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "../lib/agents";
import type { PlotData } from "./layout";

export interface Crop {
  id: string;
  name: string;
  growMin: number;
  seedCost: number;
  sellPrice: number;
  minLevel: number;
  xp: number;
}

export interface FarmState {
  level: number;
  xpIntoLevel: number;
  xpForLevel: number;
  water: number;
  waterMax: number;
  nextWaterAt: number | null;
  plots: PlotData[];
  barn: [string, number][];
  soldToday: number;
  marketCap: number;
  coins: number;
  crops: Crop[];
  now: number;
}

export type FarmLoad = { status: "loading" } | { status: "ready"; farm: FarmState } | { status: "unavailable" };

/**
 * Authoritative farm state from the core: the first `farm_state` query, then
 * every `farm://state` broadcast (sent after each successful command), with a
 * slow poll as a safety net for refills and day changes.
 */
export function useFarm(): { load: FarmLoad; retry: () => void } {
  const [load, setLoad] = useState<FarmLoad>(() => (isTauri() ? { status: "loading" } : { status: "unavailable" }));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const fetchState = (first: boolean) =>
      invoke<FarmState>("farm_state")
        .then((farm) => alive && setLoad({ status: "ready", farm }))
        .catch(() => {
          // Keep showing the last good state on a failed refresh.
          if (alive && first) setLoad({ status: "unavailable" });
        });
    void fetchState(true);
    const un = listen<FarmState>("farm://state", ({ payload }) => alive && setLoad({ status: "ready", farm: payload }));
    const id = window.setInterval(() => void fetchState(false), 30_000);
    return () => {
      alive = false;
      window.clearInterval(id);
      void un.then((f) => f());
    };
  }, [attempt]);

  const retry = useCallback(() => {
    if (!isTauri()) return;
    setLoad({ status: "loading" });
    setAttempt((a) => a + 1);
  }, []);

  return { load, retry };
}

/** Run a farm command. Success is promise fulfillment, so unit `Result<(), String>` commands work too. */
export async function farmCommand<T>(cmd: string, args: Record<string, unknown>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await invoke<T>(cmd, args) };
  } catch (error) {
    return { ok: false, error };
  }
}
