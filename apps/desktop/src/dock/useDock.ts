import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { isTauri } from "../lib/agents";

export interface DockWin {
  hwnd: number;
  title: string;
  minimized: boolean;
}

export interface DockApp {
  id: string;
  name: string;
  icon: string;
  pinned: boolean;
  running: boolean;
  active: boolean;
  windows: DockWin[];
}

export interface DockStats {
  cpu: number;
  ram: number;
  gpu: number | null;
  volume: number;
  muted: boolean;
}

export interface CursorPayload {
  x: number;
  y: number;
  inside: boolean;
}

/** Pinned + running apps, live from the core. */
export function useDockApps(): DockApp[] | null {
  const [apps, setApps] = useState<DockApp[] | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<DockApp[]>("dock_apps")
      .then((a) => alive && setApps((cur) => cur ?? a))
      .catch(() => undefined);
    const un = listen<DockApp[]>("dock://apps", ({ payload }) => setApps(payload));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);
  return apps;
}

export interface TrayItem {
  key: string;
  tip: string;
  icon: string | null;
}

/** Other apps' tray icons, live from the core (see tray.rs). */
export function useTrayIcons(): TrayItem[] {
  const [items, setItems] = useState<TrayItem[]>([]);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<TrayItem[]>("dock_tray_icons")
      .then((t) => alive && setItems(t))
      .catch(() => undefined);
    const un = listen<TrayItem[]>("dock://tray", ({ payload }) => setItems(payload));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);
  return items;
}

export function useDockStats(): DockStats | null {
  const [stats, setStats] = useState<DockStats | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<DockStats>("dock_stats")
      .then((s) => alive && setStats((cur) => cur ?? s))
      .catch(() => undefined);
    const un = listen<DockStats>("dock://stats", ({ payload }) => setStats(payload));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);
  return stats;
}

// Icons are shared by every component in this window and fetched once.
const iconCache = new Map<string, string | null>();
const iconWaiters = new Map<string, Promise<string | null>>();

function loadIcon(key: string): Promise<string | null> {
  const hit = iconCache.get(key);
  if (hit !== undefined) return Promise.resolve(hit);
  let p = iconWaiters.get(key);
  if (!p) {
    p = invoke<string | null>("dock_icon", { key })
      .catch(() => null)
      .then((v) => {
        if (iconCache.size >= 256) {
          const oldest = iconCache.keys().next();
          if (!oldest.done) iconCache.delete(oldest.value);
        }
        iconCache.set(key, v);
        iconWaiters.delete(key);
        return v;
      });
    iconWaiters.set(key, p);
  }
  return p;
}

/** App icon data URL; `undefined` while loading (show a skeleton). */
export function useIcon(key: string): string | null | undefined {
  const [icon, setIcon] = useState<string | null | undefined>(() => iconCache.get(key));
  const [forKey, setForKey] = useState(key);
  if (forKey !== key) {
    setForKey(key);
    setIcon(iconCache.get(key));
  }
  useEffect(() => {
    if (!isTauri() || iconCache.has(key)) return;
    let alive = true;
    void loadIcon(key).then((v) => alive && setIcon(v));
    return () => {
      alive = false;
    };
  }, [key]);
  return icon;
}

/** Cursor position from the core, even while the window ignores the mouse. */
export function useOverlayCursor(onMove: (c: CursorPayload) => void) {
  useEffect(() => {
    if (!isTauri()) return;
    const un = getCurrentWebviewWindow().listen<CursorPayload>("overlay://cursor", ({ payload }) => onMove(payload));
    return () => void un.then((f) => f());
  }, [onMove]);
}

/** A mouse press anywhere on screen (to close menus on outside clicks). */
export function useOverlayPress(onPress: (c: CursorPayload) => void, active: boolean) {
  useEffect(() => {
    if (!isTauri() || !active) return;
    const un = getCurrentWebviewWindow().listen<CursorPayload>("overlay://press", ({ payload }) => onPress(payload));
    return () => void un.then((f) => f());
  }, [onPress, active]);
}

/** Re-renders at each minute boundary. */
export function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let t = 0;
    const arm = () => {
      const d = new Date();
      t = window.setTimeout(() => {
        setNow(new Date());
        arm();
      }, 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 30);
    };
    arm();
    return () => window.clearTimeout(t);
  }, []);
  return now;
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/**
 * A damped spring stepped by the caller. Stiff + well damped, so it settles
 * quickly with at most a hint of overshoot.
 */
export class Spring {
  value: number;
  velocity = 0;
  target: number;
  constructor(
    initial: number,
    public stiffness = 380,
    public damping = 34,
  ) {
    this.value = initial;
    this.target = initial;
  }
  step(dt: number): boolean {
    // Semi-implicit Euler in small sub-steps for stability at low frame rates.
    const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const a = this.stiffness * (this.target - this.value) - this.damping * this.velocity;
      this.velocity += a * h;
      this.value += this.velocity * h;
    }
    const settled = Math.abs(this.target - this.value) < 0.01 && Math.abs(this.velocity) < 0.01;
    if (settled) {
      this.value = this.target;
      this.velocity = 0;
    }
    return !settled;
  }
  snap(v: number) {
    this.value = v;
    this.target = v;
    this.velocity = 0;
  }
}

/** Wi-Fi strength for the bar's glyph, refreshed every 10 s. */
export function useNetGlyph(active: boolean): { on: boolean; signal: number | null; wired: boolean } | null {
  const [state, setState] = useState<{ on: boolean; signal: number | null; wired: boolean } | null>(null);
  useEffect(() => {
    if (!isTauri() || !active) return;
    let alive = true;
    const load = () =>
      void invoke<{ available: boolean; on: boolean; connected: { signal: number } | null; wired: boolean }>("net_wifi", { scan: false })
        .then((w) => alive && setState(w.available || w.wired ? { on: w.on, signal: w.connected?.signal ?? null, wired: w.wired } : null))
        .catch(() => undefined);
    load();
    const id = window.setInterval(load, 10_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [active]);
  return active ? state : null;
}
