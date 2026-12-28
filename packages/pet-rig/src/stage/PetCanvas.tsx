import { memo, useEffect, useId, useLayoutEffect, useRef } from "react";
import { PetEngine, type Pose } from "../engine";
import { gapFor } from "../frameGap";
import { frameBudget, useLoopsPaused } from "../loops";
import { friendFor, slotOf } from "../Accessories";
import { PetScene, frameOf, petLabel, type SceneProps } from "../PetScene";
import type { PetAction } from "../types";
import { onImagesReady, paintScene } from "./painter";

export interface PetCanvasProps extends Omit<SceneProps, "pose" | "uid" | "prev"> {
  engine: PetEngine;
  paused?: boolean;
  size?: number;
  className?: string;
  title?: string;
  portrait?: boolean;
}

/** Room around the pet's box for hats, auras and particles that spill over. */
const BLEED = { x: 0.2, top: 0.14, bottom: 0.06 };

/** A pet that animates itself on a canvas, without React work per frame. */
export const PetCanvas = memo(function PetCanvas({ engine, paused = false, size = 192, className, title, portrait = false, ...scene }: PetCanvasProps) {
  const uid = useId().replace(/:/g, "");
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stopped = useLoopsPaused() || paused;
  const width = size;
  const height = portrait ? size : (size * 46) / 52;

  // The loop reads the latest props without restarting.
  const live = useRef({ scene, portrait, title });
  const redraw = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    live.current = { scene, portrait, title };
    redraw.current();
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const pad = portrait ? { x: 0, top: 0, bottom: 0 } : { x: width * BLEED.x, top: height * BLEED.top, bottom: height * BLEED.bottom };
    let dpr = 0;
    const fit = () => {
      const next = window.devicePixelRatio || 1;
      if (next === dpr) return;
      dpr = next;
      canvas.width = Math.ceil((width + pad.x * 2) * dpr);
      canvas.height = Math.ceil((height + pad.top + pad.bottom) * dpr);
      canvas.style.width = `${canvas.width / dpr}px`;
      canvas.style.height = `${canvas.height / dpr}px`;
      canvas.style.left = `${-pad.x}px`;
      canvas.style.top = `${-pad.top}px`;
    };

    engine.setFriend(friendFor(live.current.scene));
    let pose: Pose = engine.tick(0);
    let history: { now: PetAction; prev: PetAction | null } = { now: pose.action, prev: null };
    let label = "";
    let shown: SceneProps["reaction"] = null;
    const draw = () => {
      fit();
      const { scene: s, portrait: tight, title: name } = live.current;
      if (history.now !== pose.action) history = { now: pose.action, prev: history.now };
      const [vx, vy, vw] = frameOf(s, tight);
      const k = (width * dpr) / vw;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(k, 0, 0, k, pad.x * dpr - vx * k, pad.top * dpr - vy * k);
      paintScene(ctx, PetScene({ ...s, pose, uid, prev: history.prev }), { t: pose.time, scale: k, reducedMotion: pose.reducedMotion });
      const next = petLabel(s, pose, name);
      if (next !== label) {
        label = next;
        boxRef.current?.setAttribute("aria-label", label);
      }
    };
    redraw.current = draw;
    draw();
    const offImages = onImagesReady(draw);

    let raf = 0;
    let timer = 0;
    let unsubscribe: (() => void) | undefined;
    if (!stopped) {
      let last = performance.now();
      let lastDraw = 0;
      let input = false;
      const frame = (now: number) => {
        timer = 0;
        const { scene: s } = live.current;
        engine.setFriend(friendFor(s));
        if (s.reaction !== shown) {
          shown = s.reaction;
          if (shown && slotOf(shown.id) === "friend") engine.friendShow();
        }
        // A slower idle cadence must not slow simulation time. Small steps
        // keep the springs stable after a long sleep or a delayed frame.
        let elapsed = Math.min(0.3, Math.max(0, now - last) / 1000);
        while (elapsed > 0.05) {
          engine.tick(0.05);
          elapsed -= 0.05;
        }
        pose = engine.tick(elapsed);
        last = now;
        // A resting pet looks the same at a lower rate; a key strike draws at once.
        const gap = gapFor(pose, frameBudget(), !!pose.friend || !!s.equipped?.some((id) => slotOf(id) === "aura"));
        if (engine.takeUrgent() || input || now - lastDraw >= gap) {
          input = false;
          lastDraw = now;
          draw();
        }
        const wait = gap - (performance.now() - lastDraw);
        if (wait >= 30) timer = window.setTimeout(() => (raf = requestAnimationFrame(frame)), wait - 10);
        else raf = requestAnimationFrame(frame);
      };
      unsubscribe = engine.onInput(() => {
        input = true;
        if (!timer) return;
        window.clearTimeout(timer);
        timer = 0;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(frame);
      });
      raf = requestAnimationFrame(frame);
    }
    return () => {
      unsubscribe?.();
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      offImages();
      redraw.current = () => undefined;
    };
  }, [engine, stopped, width, height, portrait, uid]);

  return (
    <div ref={boxRef} role="img" className={className} style={{ position: "relative", width, height, flexShrink: 0 }}>
      <canvas ref={canvasRef} aria-hidden style={{ position: "absolute", pointerEvents: "none", maxWidth: "none" }} />
    </div>
  );
});
