import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

const ISLAND = ["cloudy.island.shelf", "cloudy.island.mode", "cloudy.clocks"];
const PET = ["cloudy.pet.position.v2", "cloudy.theme", "cloudy.theme.light", "cloudy.theme.dark"];

/** Only the one-time upgrade splash has access to the legacy profile. */
export async function exportLegacyData() {
  try {
    // Older releases may have moved the island already. Never resurrect
    // a previously deleted shelf or clock from an obsolete copy.
    const keys = localStorage.getItem("cloudy.handoff.sent") ? PET : [...ISLAND, ...PET];
    const entries = keys.flatMap((key) => {
      const value = localStorage.getItem(key);
      return value === null ? [] : [[key, value]];
    });
    await invoke("storage_handoff_put", { entries });
  } catch {
    // No migration marker was written. Retry on the next launch.
  }
}

/** Pages kept the pet's spot and the island's mode before the core did: pass them on. The core only fills gaps. */
export function handOverPlaces() {
  try {
    const mode = localStorage.getItem("cloudy.island.mode");
    if (mode === "floating" || mode === "notch") void invoke("island_mode_import", { mode }).catch(() => undefined);
    const at = JSON.parse(localStorage.getItem(PET[0]!) ?? "null") as { x: number; y: number } | null;
    if (at && Number.isFinite(at.x) && Number.isFinite(at.y)) void invoke("pet_position_import", { x: at.x, y: at.y }).catch(() => undefined);
  } catch {
    // Nothing usable was saved.
  }
}

export async function importLegacyData(target: "pet" | "island") {
  // The pet may have no page of its own, so the island collects for both.
  const keys = target === "pet" ? PET : [...ISLAND, ...PET];
  let running = Promise.resolve();
  const take = () => {
    running = running.then(async () => {
      let got = false;
      for (const key of keys) {
        const value = await invoke<string | null>("storage_handoff_take", { key });
        if (value !== null && localStorage.getItem(key) === null) {
          localStorage.setItem(key, value);
          got = true;
        }
      }
      if (got) location.reload();
    }).catch(() => undefined);
  };
  await listen("storage://handoff", take).catch(() => undefined);
  take();
}
