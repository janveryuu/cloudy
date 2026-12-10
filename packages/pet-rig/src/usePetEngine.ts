import { createElement, memo, useEffect, useState } from "react";
import { PetEngine, type Pose } from "./engine";
import type { AgentStatus, Effort, PetAction } from "./types";
import { frameBudget, useLoopsPaused, type FrameBudget } from "./loops";
import { CloudyPet, type CloudyPetProps } from "./CloudyPet";

export interface UsePetEngineOptions {
  agentStatus: AgentStatus;
  effort: Effort;
  reducedMotion?: boolean;
  /** Pause the loop (hidden window, full-screen app, quiet mode). */
  paused?: boolean;
}

const prefersReduced = () => typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);

/**
 * A PetEngine kept in sync with agent state and the reduced-motion setting,
 * without an animation loop. Pair it with <LivePet> so only the pet redraws
 * each frame, not the component that owns the engine.
 */
export function usePetController({ agentStatus, effort, reducedMotion }: Omit<UsePetEngineOptions, "paused">): PetEngine {
  const [engine] = useState(() => new PetEngine());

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

  return engine;
}

// Direct interaction and short celebrations get every frame.
const INTERACTIVE = new Set<PetAction>(["drag", "pat", "done", "cheer", "type"]);

/** How long to wait between redraws for this pose. */
function gapFor(pose: Pose, b: FrameBudget): number {
  if (INTERACTIVE.has(pose.action)) return b.activeMs;
  // Sparks and dust drift slowly: the working rate keeps them smooth.
  if (pose.particles.length > 0) return Math.min(b.workMs, b.calmMs);
  if (pose.action === "sleep") return b.sleepMs;
  if (pose.action === "idle") return b.calmMs;
  return b.workMs;
}

/** Ticks the engine on requestAnimationFrame and returns the pose to draw. */
export function usePoseLoop(engine: PetEngine, paused = false): Pose {
  const globallyPaused = useLoopsPaused();
  const stopped = paused || globallyPaused;
  const [pose, setPose] = useState<Pose>(() => engine.tick(0));

  useEffect(() => {
    if (stopped) return;
    let raf = 0;
    let timer = 0;
    let last = performance.now();
    let lastDraw = 0;
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const next = engine.tick(dt);
      // Drawing is the expensive part. A resting pet (breathing, blinking)
      // looks the same at a lower rate; anything lively gets more frames.
      // A key strike always draws this frame, whatever the budget.
      const b = frameBudget();
      const gap = gapFor(next, b);
      if (engine.takeUrgent() || now - lastDraw >= gap) {
        lastDraw = now;
        setPose(next);
      }
      // A slow budget sleeps on a timer instead of waking every display
      // frame (165 times a second on fast screens) just to skip it.
      const wait = gap - (performance.now() - lastDraw);
      if (wait >= 30) timer = window.setTimeout(() => (raf = requestAnimationFrame(frame)), wait - 10);
      else raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [engine, stopped]);

  return pose;
}

/**
 * Runs a PetEngine on requestAnimationFrame and returns the latest pose plus
 * the engine so callers can feed it input events. Re-renders the caller every
 * frame; for windows with more on screen, prefer usePetController + LivePet.
 */
export function usePetEngine({ paused = false, ...opts }: UsePetEngineOptions) {
  const engine = usePetController(opts);
  const pose = usePoseLoop(engine, paused);
  return { pose, engine };
}

export type LivePetProps = Omit<CloudyPetProps, "pose"> & { engine: PetEngine; paused?: boolean };

/** A pet that animates itself; its parent doesn't re-render per frame. */
export const LivePet = memo(function LivePet({ engine, paused, ...rest }: LivePetProps) {
  const pose = usePoseLoop(engine, paused);
  return createElement(CloudyPet, { ...rest, pose });
});
