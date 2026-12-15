import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "./agents";
import { friendly } from "./errors";

export interface GameState {
  active: boolean;
  manual: boolean;
  app: string;
  pid: number;
  /** UTC ms */
  since: number;
  fps: number | null;
}

export interface HelperStatus {
  installed: boolean;
  running: boolean;
  fps: boolean;
  cpuTemp: boolean;
  outdated: boolean;
}

const IDLE: GameState = { active: false, manual: false, app: "", pid: 0, since: 0, fps: null };

/** Game mode from the core, with the last minute of frame rates. */
export function useGameMode() {
  const [state, setState] = useState<GameState>(IDLE);
  const [fpsHistory, setHistory] = useState<number[]>([]);
  const last = useRef(0);
  useEffect(() => {
    if (!isTauri()) return;
    const apply = (s: GameState) => {
      setState(s);
      if (!s.active) {
        setHistory([]);
        return;
      }
      // One sample a second at most.
      const now = Date.now();
      if (s.fps !== null && now - last.current > 800) {
        last.current = now;
        setHistory((h) => [...h.slice(-59), s.fps!]);
      }
    };
    void invoke<GameState>("gamemode_state").then(apply).catch(() => undefined);
    const un = listen<GameState>("gamemode://state", ({ payload }) => apply(payload));
    return () => void un.then((f) => f());
  }, []);
  return { ...state, fpsHistory };
}

/** The sensors helper: status, and turning it on or off (Windows asks once). */
export function useSensorsHelper(active = true) {
  const [status, setStatus] = useState<HelperStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!isTauri() || !active) return;
    let alive = true;
    const load = () => void invoke<HelperStatus>("helper_status").then((s) => alive && setStatus(s)).catch(() => undefined);
    load();
    const id = window.setInterval(load, 5000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [active]);
  const run = useCallback(async (cmd: "helper_install" | "helper_remove") => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await invoke<HelperStatus>(cmd));
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  }, []);
  return { status, busy, error, install: () => run("helper_install"), remove: () => run("helper_remove") };
}

/** Green from 60 fps, amber from 30, red below. */
export function fpsColor(fps: number | null | undefined): string {
  if (fps === null || fps === undefined) return "var(--island-muted)";
  return fps >= 60 ? "#34c47c" : fps >= 30 ? "#f5a524" : "#ff5a5f";
}

/** "1:24:07" or "24:07" since a UTC ms start. */
export function sessionClock(since: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - since) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}
