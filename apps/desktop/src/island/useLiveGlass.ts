import { useEffect, type RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../lib/agents";

/**
 * Live glass: paints what's behind the island window (half resolution) into
 * `canvas` about ten times a second. The island is excluded from screen
 * capture while this runs, so it never sees itself.
 */
export function useLiveGlass(on: boolean, canvas: RefObject<HTMLCanvasElement | null>) {
  useEffect(() => {
    if (!on || !isTauri()) return;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      const t0 = performance.now();
      try {
        const buf = await invoke<ArrayBuffer>("dock_backdrop");
        const el = canvas.current;
        if (!alive || !el) return;
        const v = new DataView(buf);
        const w = v.getUint32(0, true);
        const h = v.getUint32(4, true);
        if (el.width !== w || el.height !== h) {
          el.width = w;
          el.height = h;
        }
        el.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(buf, 8, w * h * 4), w, h), 0, 0);
      } catch {
        return; // capture unavailable: the veil and tint still read as frosted
      }
      // shortcut: fixed ~10 fps poll; upgrade to change-driven Windows.Graphics.Capture frames if CPU cost shows up.
      if (alive) timer = window.setTimeout(() => void tick(), Math.max(0, 100 - (performance.now() - t0)));
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      void invoke("island_backdrop_stop").catch(() => undefined);
    };
  }, [on, canvas]);
}
