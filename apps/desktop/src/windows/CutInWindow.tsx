import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { CloudyPet, usePetEngine, type Performance } from "@cloudy/pet-rig";
import { useSettings } from "../lib/settings";

interface CutIn {
  kind: "water" | "stretch" | "eyes" | "posture" | "focus" | "break" | "levelup";
  title: string;
  subtitle: string | null;
}

const BAND: Record<CutIn["kind"], { bg: string; line: string }> = {
  water: { bg: "#231d5a", line: "#5b8cff" },
  stretch: { bg: "#2b1a5c", line: "#a58bff" },
  eyes: { bg: "#0f2f3e", line: "#4fd1c5" },
  posture: { bg: "#2a2150", line: "#ffb35c" },
  focus: { bg: "#2a150f", line: "#ff7a3d" },
  break: { bg: "#123528", line: "#5ee3a1" },
  levelup: { bg: "#3a2208", line: "#ffd166" },
};

const PERFORM: Record<CutIn["kind"], Performance> = {
  water: "drink",
  stretch: "stretch",
  eyes: "stretch",
  posture: "stretch",
  focus: "cheer",
  break: "cheer",
  levelup: "cheer",
};

const HOLD_MS = 1600;

/** Full-screen, click-through banner that sweeps across for 1.6 seconds. */
export function CutInWindow() {
  const [cut, setCut] = useState<CutIn | null>(null);
  const [run, setRun] = useState(0);
  const reduce = useReducedMotion();
  const [settings] = useSettings();
  const { pose, engine } = usePetEngine({ agentStatus: "idle", effort: "medium", paused: cut === null });

  useEffect(() => {
    const un = getCurrentWebviewWindow().listen<CutIn>("cutin://play", ({ payload }) => {
      setCut(payload);
      setRun((r) => r + 1);
    });
    // This window is built on demand; pick up the banner it was opened for.
    void invoke<CutIn | null>("cutin_take")
      .then((c) => {
        if (c) {
          setCut(c);
          setRun((r) => r + 1);
        }
      })
      .catch(() => undefined);
    return () => {
      void un.then((f) => f());
    };
  }, []);

  useEffect(() => {
    if (!cut) return;
    engine.perform(PERFORM[cut.kind]);
    const t = window.setTimeout(() => setCut(null), HOLD_MS);
    return () => window.clearTimeout(t);
  }, [cut, run, engine]);

  const colors = cut ? BAND[cut.kind] : BAND.water;

  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden">
      <AnimatePresence onExitComplete={() => void invoke("cutin_done").catch(() => undefined)}>
        {cut && (
          <motion.div
            key={run}
            className="absolute left-[-15vw] top-1/2 flex h-[36vh] w-[130vw] items-center"
            style={{ background: colors.bg, rotate: -7, y: "-50%", boxShadow: "0 30px 80px -20px rgba(0,0,0,0.6)" }}
            initial={reduce ? { opacity: 0 } : { clipPath: "inset(0 100% 0 0)" }}
            animate={reduce ? { opacity: 1 } : { clipPath: "inset(0 0% 0 0)" }}
            exit={reduce ? { opacity: 0 } : { clipPath: "inset(0 0 0 100%)" }}
            transition={{ duration: 0.32, ease: [0.7, 0, 0.2, 1] }}
          >
            <SpeedLines color={colors.line} />
            <div className="absolute inset-y-0 left-0 h-[3px] w-full" style={{ background: colors.line, opacity: 0.8 }} />
            <div className="absolute bottom-0 left-0 h-[3px] w-full" style={{ background: colors.line, opacity: 0.8 }} />

            <motion.div
              className="relative ml-[22vw] shrink-0"
              initial={reduce ? false : { x: -120, rotate: 7 }}
              animate={{ x: 0, rotate: 7 }}
              transition={{ type: "spring", stiffness: 260, damping: 18, delay: 0.08 }}
            >
              <CloudyPet
                pose={pose}
                size={Math.round(window.innerHeight * 0.42)}
                kind={settings["pet.main"]}
                classic={settings["pet.classic"]}
                title={settings["pet.name"] || "Cloudy"}
              />
            </motion.div>

            <motion.div
              className="relative ml-[2vw] flex flex-col"
              style={{ rotate: 7 }}
              initial={reduce ? false : { x: 140, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              transition={{ type: "spring", stiffness: 320, damping: 22, delay: 0.14 }}
            >
              <h1
                className="text-[9vh] font-black italic leading-[0.95] tracking-[-0.01em] text-white"
                style={{ WebkitTextStroke: "0.35vh #120d2b", paintOrder: "stroke fill", textShadow: `0.6vh 0.6vh 0 ${colors.line}` }}
              >
                {cut.title}
              </h1>
              {cut.subtitle && (
                <p className="mt-[1.2vh] text-[2.6vh] font-extrabold tabular-nums text-white/85">{cut.subtitle}</p>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Animated anime speed lines drawn as SVG strokes. */
function SpeedLines({ color }: { color: string }) {
  const lines = Array.from({ length: 22 }, (_, i) => ({
    y: 4 + ((i * 37) % 92),
    w: 18 + ((i * 53) % 40),
    delay: -((i * 0.137) % 0.6),
    o: 0.25 + ((i * 29) % 50) / 100,
  }));
  return (
    <svg className="absolute inset-0 h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 100" aria-hidden>
      {lines.map((l, i) => (
        <line
          key={i}
          className="cutin-line"
          x1={0}
          x2={l.w}
          y1={l.y}
          y2={l.y}
          stroke={color}
          strokeOpacity={l.o}
          strokeWidth={0.5}
          vectorEffect="non-scaling-stroke"
          style={{ animationDelay: `${l.delay}s` }}
        />
      ))}
    </svg>
  );
}
