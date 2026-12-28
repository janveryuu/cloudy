import { useEffect, useRef } from "react";
import { useLoopsPaused } from "@cloudy/pet-rig";

/**
 * Tiny endless motion for the resting island. A CSS animation redraws on every
 * screen refresh (166 times a second on a fast display) for as long as the
 * island shows, which cost more than the pet and the dock together. A few
 * steps a second look the same at this size. `paint` must be a stable function.
 */
export function useSteps<T extends HTMLElement>(everyMs: number, paint: (el: T, seconds: number) => void) {
  const ref = useRef<T>(null);
  const paused = useLoopsPaused();
  useEffect(() => {
    const el = ref.current;
    if (!el || paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const tick = () => paint(el, performance.now() / 1000);
    tick();
    const id = window.setInterval(tick, everyMs);
    return () => window.clearInterval(id);
  }, [everyMs, paint, paused]);
  return ref;
}

/** Equaliser bar height, 0.3..1; neighbours move out of step. */
export function barScale(seconds: number, bar: number): number {
  return 0.3 + 0.7 * Math.abs(Math.sin(seconds * 3.5 + bar * 1.3));
}

/** A slow breath, 0 (out) to 1 (in), once every `period` seconds. */
export function breath(seconds: number, period: number): number {
  return (1 - Math.cos((seconds / period) * Math.PI * 2)) / 2;
}

export function paintBars(el: HTMLElement, seconds: number) {
  for (let i = 0; i < el.children.length; i++) (el.children[i] as HTMLElement).style.transform = `scaleY(${barScale(seconds, i).toFixed(2)})`;
}

export function paintRing(el: HTMLElement, seconds: number) {
  const b = breath(seconds, 3.6);
  el.style.opacity = (1 - 0.28 * b).toFixed(2);
  el.style.transform = `scale(${(1 - 0.1 * b).toFixed(3)})`;
}

export function paintAlert(el: HTMLElement, seconds: number) {
  el.style.opacity = (1 - 0.5 * breath(seconds, 2)).toFixed(2);
}
