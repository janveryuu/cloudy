import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** Browser data the island saved before it moved to the GPU web profile (see handoff.rs). */
const KEYS = ["cloudy.island.shelf", "cloudy.island.mode", "cloudy.clocks"] as const;
const DONE = "cloudy.handoff.sent";

/** Pet window (still in the old profile): hand the island's old data to the core, once. */
export function sendIslandData() {
  try {
    if (localStorage.getItem(DONE)) return;
    const entries = KEYS.flatMap((k) => {
      const v = localStorage.getItem(k);
      return v ? [[k, v] as [string, string]] : [];
    });
    void invoke("storage_handoff_put", { entries })
      .then(() => localStorage.setItem(DONE, "1"))
      .catch(() => undefined);
  } catch {
    // non-fatal: the island just starts fresh
  }
}

/**
 * Island window: take any data still waiting. Reloads once if something
 * arrived, so the shelf, mode and clocks read it from the start.
 */
export function takeIslandData() {
  const take = async () => {
    let got = false;
    for (const k of KEYS) {
      if (localStorage.getItem(k) !== null) continue;
      const v = await invoke<string | null>("storage_handoff_take", { key: k }).catch(() => null);
      if (v !== null) {
        localStorage.setItem(k, v);
        got = true;
      }
    }
    if (got) location.reload();
  };
  void take();
  // The pet may hand over a moment after the island starts.
  void listen("storage://handoff", () => void take());
}
