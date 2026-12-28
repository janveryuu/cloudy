import { invoke } from "@tauri-apps/api/core";
import { BUDGETS, frameBudget } from "@cloudy/pet-rig";
import { glassDelay } from "./budget";

function equal(a: Uint32Array | undefined, b: Uint32Array) {
  if (a?.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** One capture in flight. Never re-upload or repaint an identical screen strip. */
export function streamGlass(paint: (buf: ArrayBuffer, width: number, height: number) => void, fallback?: () => void) {
  let alive = true;
  let timer = 0;
  let previous: Uint32Array | undefined;
  let unchanged = 0;
  const tick = async () => {
    try {
      const buf = await invoke<ArrayBuffer>("dock_backdrop");
      if (!alive) return;
      if (buf.byteLength === 0) {
        previous = undefined;
        unchanged = 0;
        timer = window.setTimeout(() => void tick(), 500);
        return;
      }
      const pixels = new Uint32Array(buf);
      if (equal(previous, pixels)) {
        unchanged++;
      } else {
        unchanged = 0;
        previous = pixels;
        const header = new DataView(buf);
        paint(buf, header.getUint32(0, true), header.getUint32(4, true));
      }
      timer = window.setTimeout(() => void tick(), glassDelay(unchanged, frameBudget() === BUDGETS.smooth));
    } catch {
      if (alive) fallback?.();
    }
  };
  void tick();
  return () => {
    alive = false;
    window.clearTimeout(timer);
    previous = undefined;
  };
}
