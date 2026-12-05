import { useEffect, useState } from "react";
import { PetEngine, type Pose } from "./engine";
import type { AgentStatus, Effort } from "./types";
import { useLoopsPaused } from "./loops";

export interface UsePetEngineOptions {
  agentStatus: AgentStatus;
  effort: Effort;
  reducedMotion?: boolean;
  /** Pause the loop (hidden window, full-screen app, quiet mode). */
  paused?: boolean;
}

/**
 * Runs a PetEngine on requestAnimationFrame and returns the latest pose plus
 * the engine so callers can feed it input events.
 */
/** Redraw interval for a resting pet. */
const CALM_FRAME_MS = 50;

const prefersReduced = () => typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);

export function usePetEngine({ agentStatus, effort, reducedMotion, paused = false }: UsePetEngineOptions) {
  const [engine] = useState(() => new PetEngine());
  const globallyPaused = useLoopsPaused();
  const stopped = paused || globallyPaused;

  const [pose, setPose] = useState<Pose>(() => engine.tick(0));

  useEffect(() => {
    engine.setAgent(agentStatus, effort);
  }, [engine, agentStatus, effort]);

  useEffect(() => {
    // Follow the Windows "animation effects" setting unless the caller decides.
    if (reducedMotion !== undefined) {
      engine.reducedMotion = reducedMotion;
      return;
    }
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    engine.reducedMotion = prefersReduced();
    const on = () => (engine.reducedMotion = prefersReduced());
    mq?.addEventListener("change", on);
    return () => mq?.removeEventListener("change", on);
  }, [engine, reducedMotion]);

  useEffect(() => {
    if (stopped) return;
    let raf = 0;
    let last = performance.now();
    let lastDraw = 0;
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const next = engine.tick(dt);
      // Drawing is the expensive part. A resting pet (breathing, blinking)
      // looks the same at 20 fps; anything lively gets every frame.
      const calm = (next.action === "idle" || next.action === "sleep") && next.particles.length === 0;
      if (!calm || now - lastDraw >= CALM_FRAME_MS) {
        lastDraw = now;
        setPose(next);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [engine, stopped]);

  return { pose, engine };
}
