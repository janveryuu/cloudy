import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { isTauri } from "../lib/agents";

export interface Privacy {
  mic: string[];
  camera: string[];
}

export interface Power {
  hasBattery: boolean;
  plugged: boolean;
  percent: number | null;
}

export type Hud = { kind: "volume"; value: number; muted: boolean } | { kind: "brightness"; value: number };

/** A short-lived pill message. `until` is a performance.now() deadline. */
export type Flash =
  | { kind: "hud"; hud: Hud; until: number }
  | { kind: "toast"; app: string; title: string; body: string; until: number }
  | { kind: "download"; name: string; path: string; until: number }
  | { kind: "power"; power: Power; until: number }
  | { kind: "privacy"; device: "mic" | "camera"; app: string; until: number };

const HOLD = { hud: 1600, toast: 5000, download: 5000, power: 3500, privacy: 3500 } as const;

const listen = <T,>(event: string, on: (p: T) => void) => getCurrentWebviewWindow().listen<T>(event, ({ payload }) => on(payload));

/**
 * What the PC is doing that the island shows: mic/camera users (always, as
 * dots) and short flashes for volume, brightness, notifications, downloads,
 * the charger and a mic or camera turning on.
 */
export function useIslandLive() {
  const [privacy, setPrivacy] = useState<Privacy | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const prev = useRef<{ privacy: Privacy | null; power: Power | null }>({ privacy: null, power: null });

  useEffect(() => {
    if (!isTauri()) return;
    const show = (f: Flash) => setFlash((cur) => (cur && cur.kind === "hud" && f.kind !== "hud" && cur.until > performance.now() ? cur : f));
    const now = () => performance.now();
    invoke<[Privacy | null, Power | null]>("island_sense_now")
      .then(([p, w]) => {
        prev.current = { privacy: p, power: w };
        setPrivacy(p);
      })
      .catch(() => undefined);
    const uns = [
      listen<Privacy | null>("island://privacy", (p) => {
        const was = prev.current.privacy;
        prev.current.privacy = p;
        setPrivacy(p);
        const cam = p?.camera.find((a) => !was?.camera.includes(a));
        const mic = p?.mic.find((a) => !was?.mic.includes(a));
        if (cam) show({ kind: "privacy", device: "camera", app: cam, until: now() + HOLD.privacy });
        else if (mic) show({ kind: "privacy", device: "mic", app: mic, until: now() + HOLD.privacy });
      }),
      listen<Power | null>("island://power", (w) => {
        const was = prev.current.power;
        prev.current.power = w;
        // Only the moments that matter: plugging in or out, and a full battery.
        if (!w?.hasBattery || !was) return;
        const full = w.plugged && w.percent === 100 && was.percent !== 100;
        if (w.plugged !== was.plugged || full) show({ kind: "power", power: w, until: now() + HOLD.power });
      }),
      listen<Hud>("island://hud", (hud) => show({ kind: "hud", hud, until: now() + HOLD.hud })),
      listen<{ name: string; path: string }>("island://download", (d) => show({ kind: "download", ...d, until: now() + HOLD.download })),
      listen<{ app: string; title: string; body: string }>("island://toast", (t) => show({ kind: "toast", ...t, until: now() + HOLD.toast })),
    ];
    return () => uns.forEach((u) => void u.then((f) => f()));
  }, []);

  // Clear a flash when its time is up.
  useEffect(() => {
    if (!flash) return;
    const t = window.setTimeout(() => setFlash(null), Math.max(0, flash.until - performance.now()));
    return () => window.clearTimeout(t);
  }, [flash]);

  return { privacy, flash, dismiss: () => setFlash(null) };
}
