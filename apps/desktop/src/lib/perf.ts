import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { readSettings, subscribeSettings } from "./settings";
import { BUDGETS, setFrameBudget } from "@cloudy/pet-rig";

import { chooseBudget, type PerfMode } from "./budget";
export type { PerfMode } from "./budget";

interface BatteryLike {
  charging: boolean;
  addEventListener(type: "chargingchange", fn: () => void): void;
}

let mode: PerfMode = "auto";
let onBattery = false;
let saverOn = false;
let lastReported: boolean | undefined;
const listeners = new Set<() => void>();

function apply() {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const budget = chooseBudget(mode, onBattery, navigator.hardwareConcurrency || 8, memory);
  const saver = budget === BUDGETS.saver;
  setFrameBudget(budget);
  if (document.documentElement.dataset.window === "pet" && lastReported !== saver) {
    lastReported = saver;
    void invoke("power_saver_changed", { active: saver }).catch(() => undefined);
  }
  // CSS hook: home.css pauses endless decorative loops in Battery saver.
  document.documentElement.dataset.saver = saver ? "on" : "off";
  if (saver !== saverOn) {
    saverOn = saver;
    listeners.forEach((l) => l());
  }
}

/** True while Battery saver is on (by setting, or on Auto for battery and low-end PCs). */
export function useSaverMode(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => saverOn,
    () => saverOn,
  );
}

/** Follow the Performance setting (and, on Auto, the battery) in this window. */
export function startPerfMode() {
  const sync = () => {
    mode = readSettings().values["perf.mode"] as PerfMode;
    apply();
  };
  subscribeSettings(sync);
  sync();
  const getBattery = (navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }).getBattery;
  if (getBattery) {
    void getBattery
      .call(navigator)
      .then((b) => {
        const update = () => {
          onBattery = !b.charging;
          apply();
        };
        update();
        b.addEventListener("chargingchange", update);
      })
      .catch(() => undefined);
  }
}
