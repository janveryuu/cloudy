import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { BUDGETS, setFrameBudget } from "@cloudy/pet-rig";

export type PerfMode = "auto" | "smooth" | "saver";

interface BatteryLike {
  charging: boolean;
  addEventListener(type: "chargingchange", fn: () => void): void;
}

/** Low-end PC: few cores or little memory. */
function lowEnd(): boolean {
  const cores = navigator.hardwareConcurrency || 8;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  return cores <= 4 || mem <= 4;
}

let mode: PerfMode = "auto";
let onBattery = false;

function apply() {
  const saver = mode === "saver" || (mode === "auto" && (lowEnd() || onBattery));
  setFrameBudget(saver ? BUDGETS.saver : BUDGETS.smooth);
}

/** Follow the Performance setting (and, on Auto, the battery) in this window. */
export function startPerfMode() {
  void invoke<Record<string, string>>("settings_get")
    .then((s) => {
      mode = (s["perf.mode"] as PerfMode) ?? "auto";
      apply();
    })
    .catch(() => undefined);
  void listen<{ key: string; value: string }>("settings://changed", ({ payload }) => {
    if (payload.key !== "perf.mode") return;
    mode = payload.value as PerfMode;
    apply();
  });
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
  apply();
}
