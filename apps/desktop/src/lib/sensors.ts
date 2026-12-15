import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "./agents";

export interface Gpu {
  name: string;
  usage: number | null;
  temp: number | null;
  vramUsedMb: number | null;
  vramTotalMb: number | null;
  clockMhz: number | null;
  powerW: number | null;
}

export interface AppUse {
  name: string;
  exe: string;
  cpu: number;
  memMb: number;
}

export interface Snapshot {
  /** UTC ms */
  at: number;
  cpu: number;
  cpuName: string;
  cpuMhz: number | null;
  cores: number;
  threads: number;
  ram: number;
  ramUsedGb: number;
  ramTotalGb: number;
  gpu: Gpu | null;
  diskReadBps: number | null;
  diskWriteBps: number | null;
  netDownBps: number | null;
  netUpBps: number | null;
  topCpu: AppUse[];
  topMem: AppUse[];
  cpuTemp: number | null;
  history: { cpu: number[]; gpu: number[]; ram: number[] };
}

/**
 * Full PC figures while the calling panel is mounted. The core samples only
 * while someone watches, so this renews its watch every few seconds and
 * drops it on unmount.
 */
export function useSensors(id: string, active = true): Snapshot | null {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  useEffect(() => {
    if (!isTauri() || !active) return;
    let alive = true;
    const watch = (on: boolean) => invoke<Snapshot | null>("sensors_watch", { id, on });
    void watch(true)
      .then((s) => alive && s && setSnap((cur) => cur ?? s))
      .catch(() => undefined);
    const renew = window.setInterval(() => void watch(true).catch(() => undefined), 3000);
    const un = listen<Snapshot>("sensors://snapshot", ({ payload }) => alive && setSnap(payload));
    return () => {
      alive = false;
      window.clearInterval(renew);
      void watch(false).catch(() => undefined);
      void un.then((f) => f());
    };
  }, [id, active]);
  return snap;
}

/** "1.2 MB/s", "340 KB/s", "0 B/s" */
export function formatRate(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return "—";
  const units = ["B/s", "KB/s", "MB/s", "GB/s"];
  let v = Math.max(0, bps);
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/** "1.9 GB" from MB, "640 MB" below a gigabyte. */
export function formatMb(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

/** Green → amber → red as a load or temperature climbs. */
export function heat(value: number | null | undefined, warn: number, hot: number): "ok" | "warn" | "hot" {
  if (value === null || value === undefined) return "ok";
  return value >= hot ? "hot" : value >= warn ? "warn" : "ok";
}

export const HEAT_COLOR = { ok: "#34c47c", warn: "#f5a524", hot: "#ff5a5f" } as const;
