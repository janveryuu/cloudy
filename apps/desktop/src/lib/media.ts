import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "./agents";

export interface MediaState {
  available: boolean;
  title: string;
  artist: string;
  album: string;
  app: string;
  playing: boolean;
  shuffle: boolean | null;
  repeat: "none" | "track" | "list" | null;
  positionMs: number;
  durationMs: number;
  sampledAt: number;
  artwork: string | null;
}

export type MediaCommand =
  | { type: "toggle" }
  | { type: "next" }
  | { type: "previous" }
  | { type: "seek"; positionMs: number }
  | { type: "shuffle"; on: boolean }
  | { type: "repeat"; mode: "none" | "track" | "list" };

const EMPTY: MediaState = {
  available: false,
  title: "",
  artist: "",
  album: "",
  app: "",
  playing: false,
  shuffle: null,
  repeat: null,
  positionMs: 0,
  durationMs: 0,
  sampledAt: 0,
  artwork: null,
};

export function useMedia() {
  const [state, setState] = useState<MediaState>(EMPTY);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<MediaState>("media_state")
      .then((s) => alive && setState(s))
      .catch(() => undefined);
    const un = listen<MediaState>("media://state", ({ payload }) => setState(payload));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);

  const send = useCallback((command: MediaCommand) => {
    setError(null);
    // Optimistic: flip play state right away; the next poll confirms it.
    if (command.type === "toggle") {
      setState((s) => ({ ...s, playing: !s.playing, positionMs: livePosition(s), sampledAt: Date.now() }));
    }
    if (command.type === "seek") setState((s) => ({ ...s, positionMs: command.positionMs, sampledAt: Date.now() }));
    if (!isTauri()) return;
    // Rust serde expects snake_case fields inside the tagged enum.
    const payload = command.type === "seek" ? { type: "seek", position_ms: Math.round(command.positionMs) } : command;
    invoke("media_command", { command: payload }).catch((e: unknown) => setError(String(e)));
  }, []);

  return { media: state, send, error };
}

export function livePosition(s: MediaState, now = Date.now()): number {
  if (!s.playing) return s.positionMs;
  const p = s.positionMs + (now - s.sampledAt);
  return s.durationMs > 0 ? Math.min(p, s.durationMs) : p;
}

/** Re-render on a timer while playing so the scrubber moves. */
export function useLivePosition(s: MediaState): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!s.playing) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [s.playing]);
  return livePosition(s, now);
}

export function formatTrackTime(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(t / 60)}:${(t % 60).toString().padStart(2, "0")}`;
}
