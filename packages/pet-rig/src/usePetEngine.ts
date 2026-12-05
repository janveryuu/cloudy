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
export function usePetEngine({ agentStatus, effort, reducedMotion = false, paused = false }: UsePetEngineOptions) {
  const [engine] = useState(() => new PetEngine());
  const globallyPaused = useLoopsPaused();
  const stopped = paused || globallyPaused;

  const [pose, setPose] = useState<Pose>(() => engine.tick(0));

  useEffect(() => {
    engine.setAgent(agentStatus, effort);
  }, [engine, agentStatus, effort]);

  useEffect(() => {
    engine.reducedMotion = reducedMotion;
  }, [engine, reducedMotion]);

  useEffect(() => {
    if (stopped) return;
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setPose(engine.tick(dt));
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [engine, stopped]);

  return { pose, engine };
}
