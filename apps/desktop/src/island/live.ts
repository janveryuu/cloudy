import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { isTauri } from "../lib/agents";
import { advance, EMPTY_QUEUE, makePopup, pause, push, releaseHeld, type BtDevice, type Popup, type PopupBody, type QueueState } from "./popups";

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

const listen = <T,>(event: string, on: (p: T) => void) => getCurrentWebviewWindow().listen<T>(event, ({ payload }) => on(payload));

type Action = { t: "push"; p: Popup; quiet: boolean } | { t: "advance" } | { t: "pause"; on: boolean } | { t: "release" } | { t: "clear" };

function reducer(s: QueueState, a: Action): QueueState {
  const now = performance.now();
  switch (a.t) {
    case "push":
      return push(s, a.p, now, a.quiet);
    case "advance":
      return advance(s, now);
    case "pause":
      return pause(s, a.on, now);
    case "release":
      return releaseHeld(s, now);
    case "clear":
      return EMPTY_QUEUE;
  }
}

/** Battery levels worth a warning while unplugged. */
const LOW = [20, 10, 5];

/**
 * What the PC is doing that the island shows: mic/camera users (always, as
 * dots) and smart popups for volume, brightness, notifications, downloads,
 * devices, Wi-Fi, screenshots, the charger and low battery.
 * `quiet`: Do not disturb, quiet hours or a game: only urgent popups show.
 */
export function useIslandLive(quiet: boolean) {
  const [privacy, setPrivacy] = useState<Privacy | null>(null);
  const [q, dispatch] = useReducer(reducer, EMPTY_QUEUE);
  const prev = useRef<{ privacy: Privacy | null; power: Power | null }>({ privacy: null, power: null });
  const quietRef = useRef(quiet);
  useEffect(() => {
    quietRef.current = quiet;
  });

  const show = useCallback((body: PopupBody) => dispatch({ t: "push", p: makePopup(body), quiet: quietRef.current }), []);

  useEffect(() => {
    if (!isTauri()) return;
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
        if (cam) show({ kind: "privacy", device: "camera", app: cam });
        else if (mic) show({ kind: "privacy", device: "mic", app: mic });
      }),
      listen<Power | null>("island://power", (w) => {
        const was = prev.current.power;
        prev.current.power = w;
        if (!w?.hasBattery || !was) return;
        const full = w.plugged && w.percent === 100 && was.percent !== 100;
        if (w.plugged !== was.plugged || full) show({ kind: "power", power: w, low: false });
        else if (!w.plugged && w.percent !== null && was.percent !== null && LOW.some((l) => w.percent! <= l && was.percent! > l)) show({ kind: "power", power: w, low: true });
      }),
      listen<Hud>("island://hud", (hud) => show({ kind: "hud", hud })),
      listen<{ name: string; path: string }>("island://download", (d) => show({ kind: "download", ...d })),
      listen<{ app: string; title: string; body: string }>("island://toast", (t) => show({ kind: "toast", ...t, count: 1 })),
      listen<{ device: BtDevice; connected: boolean }>("island://device", (d) => show({ kind: "device", ...d })),
      listen<{ ssid: string | null; signal: number }>("island://wifi", (w) => show({ kind: "wifi", ...w })),
      listen<{ name: string; path: string }>("island://screenshot", (s) => show({ kind: "screenshot", ...s })),
    ];
    return () => uns.forEach((u) => void u.then((f) => f()));
  }, [show]);

  // Next popup when this one's time is up (the timer stops while paused).
  const { current, until } = q;
  useEffect(() => {
    if (!current || until === null) return;
    const t = window.setTimeout(() => dispatch({ t: "advance" }), Math.max(0, until - performance.now()));
    return () => window.clearTimeout(t);
  }, [current, until]);

  // Quiet time ended: one digest of what was held.
  useEffect(() => {
    if (!quiet) dispatch({ t: "release" });
  }, [quiet]);

  return {
    privacy,
    popup: q.current,
    until: q.until,
    left: q.left,
    paused: q.current !== null && q.until === null,
    show,
    dismiss: useCallback(() => dispatch({ t: "advance" }), []),
    setPaused: useCallback((on: boolean) => dispatch({ t: "pause", on }), []),
  };
}
