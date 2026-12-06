import { useMemo, useRef, useState, type RefObject } from "react";
import { animate, motion, useMotionValue, useTransform, type AnimationPlaybackControls, type MotionValue } from "motion/react";
import { LivePet, usePetController, type ClassicLook, type PetEngine, type PetKind } from "@cloudy/pet-rig";
import { Basket, Drop, SeedPouch, WateringCan } from "./FarmProps";
import type { Pt, StageBox } from "./layout";

/** What a farm pet is visibly doing. */
export type Act = "plant" | "water" | "harvest" | "sell" | null;

export interface ActorView {
  /** 1 faces right, -1 faces left. */
  facing: 1 | -1;
  walking: boolean;
  act: Act;
  /** Holding a basket: the crop in it, or "" for an empty basket. */
  carry: string | null;
}

/** How a pet gets somewhere: trot along the path, fade across it (reduced motion), or appear there (hidden window). */
export type Travel = "walk" | "fade" | "jump";

export interface Actor {
  engine: PetEngine;
  xp: MotionValue<number>;
  yp: MotionValue<number>;
  fade: MotionValue<number>;
  pos(): Pt;
  set(v: Partial<ActorView>): void;
  walk(path: Pt[], signal: AbortSignal, travel: Travel): Promise<void>;
  stop(): void;
}

/** Trot speed in pane px per second. */
const SPEED = 250;

function tween(mv: MotionValue<number>, to: number, duration: number, signal: AbortSignal, track: Set<AnimationPlaybackControls>): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const c = animate(mv, to, { duration, ease: "linear" });
    track.add(c);
    const finish = () => {
      track.delete(c);
      signal.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = () => {
      c.stop();
      finish();
    };
    signal.addEventListener("abort", onAbort, { once: true });
    void c.then(finish, finish);
  });
}

/**
 * A farm pet's position and pose, driven imperatively by the chore director.
 * Positions are stage percent, so a resize mid-walk just rescales the path.
 */
export function useActor(home: Pt, box: RefObject<StageBox>): { actor: Actor; view: ActorView } {
  const engine = usePetController({ agentStatus: "idle", effort: "low" });
  const xp = useMotionValue(home.x);
  const yp = useMotionValue(home.y);
  const fade = useMotionValue(1);
  const [view, setView] = useState<ActorView>({ facing: 1, walking: false, act: null, carry: null });
  const running = useRef(new Set<AnimationPlaybackControls>());

  const actor = useMemo<Actor>(() => {
    // Skip no-op updates so idle cleanups never re-render.
    const set = (v: Partial<ActorView>) =>
      setView((s) => ((Object.keys(v) as (keyof ActorView)[]).every((k) => s[k] === v[k]) ? s : { ...s, ...v }));
    return {
      engine,
      xp,
      yp,
      fade,
      pos: () => ({ x: xp.get(), y: yp.get() }),
      set,
      stop() {
        for (const c of running.current) c.stop();
        running.current.clear();
        set({ walking: false, act: null });
      },
      async walk(path, signal, travel) {
        if (path.length === 0 || signal.aborted) return;
        const end = path[path.length - 1]!;
        if (travel === "jump") {
          xp.set(end.x);
          yp.set(end.y);
          return;
        }
        if (travel === "fade") {
          await tween(fade, 0, 0.12, signal, running.current);
          xp.set(end.x);
          yp.set(end.y);
          await tween(fade, 1, 0.16, signal, running.current);
          fade.set(1);
          return;
        }
        set({ walking: true });
        try {
          for (const p of path) {
            if (signal.aborted) return;
            const b = box.current;
            const dx = ((p.x - xp.get()) / 100) * b.w;
            const dy = ((p.y - yp.get()) / 100) * b.h;
            const dist = Math.hypot(dx, dy);
            if (dist < 0.5) continue;
            if (Math.abs(dx) > 1) set({ facing: dx > 0 ? 1 : -1 });
            const duration = Math.max(0.12, dist / SPEED);
            await Promise.all([tween(xp, p.x, duration, signal, running.current), tween(yp, p.y, duration, signal, running.current)]);
          }
        } finally {
          set({ walking: false });
        }
      },
    };
  }, [engine, xp, yp, fade, box]);

  return { actor, view };
}

export interface FarmPetProps {
  actor: Actor;
  view: ActorView;
  stageW: MotionValue<number>;
  stageH: MotionValue<number>;
  size: number;
  kind: PetKind;
  classic?: ClassicLook | string | null;
  equipped?: readonly string[];
  paused: boolean;
}

/**
 * A pet standing on the farm: feet on its stage point, facing its chore, with
 * whatever tool the chore needs. Decorative: the farm announces outcomes.
 */
export function FarmPet({ actor, view, stageW, stageH, size, kind, classic, equipped, paused }: FarmPetProps) {
  const x = useTransform([actor.xp, stageW], ([p = 0, w = 0]: number[]) => (p * w) / 100);
  const y = useTransform([actor.yp, stageH], ([p = 0, h = 0]: number[]) => (p * h) / 100);
  const h = (size * 46) / 52;
  const prop = (s: number) => Math.round(size * s);
  return (
    <motion.div className="farm-pet pointer-events-none absolute left-0 top-0" style={{ x, y, opacity: actor.fade }} aria-hidden>
      {/* The pet's feet sit at 82.6% of its box (CloudyPet draws feet at y = 8 of a -30..16 box). */}
      <div className="relative" style={{ width: size, height: h, transform: "translate(-50%, -82.6%)" }}>
        <div className={`farm-facing relative h-full w-full ${view.walking ? "farm-trot" : ""}`} style={{ transform: `scaleX(${view.facing})` }}>
          <LivePet engine={actor.engine} paused={paused} size={size} kind={kind} classic={classic} equipped={equipped} />
          {view.act === "water" && (
            <>
              <span className="farm-can absolute" style={{ left: "62%", top: "52%" }}>
                <WateringCan size={prop(0.22)} />
              </span>
              <span className="farm-drops absolute" style={{ left: `calc(62% + ${prop(0.2)}px)`, top: "52%" }}>
                {[0, 1, 2, 3].map((i) => (
                  <span key={i} className="farm-drop absolute" style={{ animationDelay: `${0.18 + i * 0.12}s` }}>
                    <Drop size={prop(0.045)} />
                  </span>
                ))}
              </span>
            </>
          )}
          {view.act === "plant" && (
            <>
              <span className="farm-pouch absolute" style={{ left: "63%", top: "56%" }}>
                <SeedPouch size={prop(0.16)} />
              </span>
              <span className="absolute" style={{ left: `calc(63% + ${prop(0.14)}px)`, top: "64%" }}>
                {[0, 1, 2].map((i) => (
                  <span key={i} className="farm-seed absolute" style={{ animationDelay: `${0.25 + i * 0.1}s`, left: i * 4 }} />
                ))}
              </span>
            </>
          )}
          {(view.act === "harvest" || view.act === "sell" || view.carry !== null) && (
            <span className="farm-basket absolute" style={{ left: "60%", top: "60%" }}>
              <Basket size={prop(0.22)} crop={view.carry || null} />
            </span>
          )}
        </div>
      </div>
    </motion.div>
  );
}
