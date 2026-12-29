import { memo, useEffect, useId, useLayoutEffect, useRef } from "react";
import type { PetEngine } from "../engine";
import { useLoopsPaused } from "../loops";
import { onImagesReady } from "./painter";
import { PetPlay, petBox, type PlayScene } from "./play";

export interface PetCanvasProps extends PlayScene {
  engine: PetEngine;
  paused?: boolean;
  size?: number;
  className?: string;
  title?: string;
  portrait?: boolean;
}

/** A pet that animates itself on a canvas, without React work per frame. */
export const PetCanvas = memo(function PetCanvas({ engine, paused = false, size = 192, className, title, portrait = false, ...scene }: PetCanvasProps) {
  const uid = useId().replace(/:/g, "");
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stopped = useLoopsPaused() || paused;
  const { width, height } = petBox(size, portrait);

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
    const { pad } = petBox(width, portrait);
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

    const play = new PetPlay(engine, uid, live.current.scene);
    let label = "";
    const draw = () => {
      fit();
      play.scene = live.current.scene;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      play.draw(ctx, width * dpr, pad.x * dpr, pad.top * dpr, live.current.portrait);
      const next = play.label(live.current.title);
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
      play.start(performance.now());
      let input = false;
      const frame = (now: number) => {
        timer = 0;
        play.scene = live.current.scene;
        const { due, gap } = play.step(now, input);
        input = false;
        if (due) draw();
        const wait = gap - (performance.now() - play.drawnAt);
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
