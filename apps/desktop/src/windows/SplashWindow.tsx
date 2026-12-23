import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { SCENE_H, SCENE_W, SunsetScene } from "../splash/SunsetScene";
import { isTauri } from "../lib/agents";
import { useT } from "../lib/i18n";

interface Boot {
  done: number;
  total: number;
  leaving: boolean;
}

/**
 * Launch splash: Cloudy hops through a sunset while the windows really start.
 * It is always Cloudy, whichever pet you chose. The core closes it when every
 * window reports ready (boot.rs).
 */
export function SplashWindow() {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [boot, setBoot] = useState<Boot>({ done: 0, total: 1, leaving: false });
  const leaving = useRef(false);

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const on = (b: Boot) => {
      if (!alive) return;
      leaving.current ||= b.leaving;
      setBoot(b);
    };
    const un = listen<Boot>("boot://progress", ({ payload }) => on(payload));
    void un.then(() => invoke<Boot>("boot_state").then(on).catch(() => undefined));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);

  // Text waits for its own font (briefly), so it never swaps mid-splash.
  const [fontReady, setFontReady] = useState(false);
  useEffect(() => {
    let alive = true;
    const show = () => alive && setFontReady(true);
    const cap = window.setTimeout(show, 600);
    document.fonts.load('800 17px "Nunito Variable"').then(show, show);
    return () => {
      alive = false;
      window.clearTimeout(cap);
    };
  }, []);

  // Layout effect: the first frame is painted before the card is ever shown.
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(SCENE_W * dpr);
    el.height = Math.round(SCENE_H * dpr);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const scene = new SunsetScene(el, reduced);
    scene.draw(0);
    const start = performance.now();
    let raf = 0;
    let last = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < 15) return;
      last = now;
      const s = (now - start) / 1000;
      if (leaving.current) scene.leave(s);
      scene.draw(s);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  const pct = Math.max(8, (boot.done / Math.max(1, boot.total)) * 100);
  return (
    <div className="grid h-full w-full place-items-center">
      <div
        className="relative overflow-hidden rounded-[28px] transition-[opacity,transform] duration-300 ease-out"
        style={{
          width: SCENE_W,
          height: SCENE_H,
          boxShadow: "0 18px 34px -14px rgb(60 20 50 / 0.55)",
          opacity: boot.leaving ? 0 : 1,
          transform: boot.leaving ? "scale(1.04)" : "none",
          transitionDelay: boot.leaving ? "420ms" : "0ms",
        }}
      >
        <canvas ref={canvas} aria-hidden className="block" style={{ width: SCENE_W, height: SCENE_H }} />
        <div className="absolute inset-x-0 bottom-5 flex flex-col items-center gap-2 transition-opacity duration-200" style={{ opacity: fontReady ? 1 : 0 }}>
          <p className="text-[1.05rem] font-extrabold tracking-[-0.01em] text-[#5a2348]">{t("splash.waking")}</p>
          <div className="h-1.5 w-40 overflow-hidden rounded-full bg-[#5a2348]/20" role="progressbar" aria-label={t("splash.waking")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
            <div className="h-full rounded-full bg-[#e2553f] transition-[width] duration-500 ease-out" style={{ width: `${pct}%` }} />
          </div>
        </div>
      </div>
    </div>
  );
}
