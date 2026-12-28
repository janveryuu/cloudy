import { useEffect, type RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../lib/agents";

import { useLoopsPaused } from "@cloudy/pet-rig";
import { useSaverMode } from "../lib/perf";
import { streamGlass } from "../lib/glass";

export function useLiveGlass(on: boolean, canvas: RefObject<HTMLCanvasElement | null>) {
  const paused = useLoopsPaused();
  const saver = useSaverMode();
  useEffect(() => {
    if (!on || !isTauri() || paused || saver) return;
    const el = canvas.current;
    if (!el) return;
    const stop = streamGlass((buf, w, h) => {
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
      }
      el.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(buf, 8, w * h * 4), w, h), 0, 0);
    });
    return () => {
      stop();
      // Never leave a stale screen capture in the frosted fallback.
      el.width = 0;
      void invoke("island_backdrop_stop").catch(() => undefined);
    };
  }, [on, paused, saver, canvas]);
}
