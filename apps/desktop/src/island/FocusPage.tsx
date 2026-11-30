import type { ReactNode } from "react";
import { Minus, Pause, Play, Plus, RotateCcw, SkipForward } from "lucide-react";
import { formatClock, useFocus, useRemaining, type FocusPhase } from "../lib/focus";

const TABS: { phase: FocusPhase; label: string }[] = [
  { phase: "work", label: "Work time" },
  { phase: "short-break", label: "Short break" },
  { phase: "long-break", label: "Long break" },
];

export function FocusPage() {
  const [focus, send] = useFocus();
  const remaining = useRemaining(focus);
  const idle = !focus.running && remaining === lengthOf(focus.phase, focus.lengths) * 60_000;
  const minutes = lengthOf(focus.phase, focus.lengths);

  return (
    <div className="flex h-full flex-col justify-between">
      <div className="flex items-center gap-4 text-[0.8rem]">
        {TABS.map((t) => (
          <button
            key={t.phase}
            type="button"
            onClick={() => send({ type: "select", phase: t.phase })}
            className={`transition-colors duration-150 ${
              focus.phase === t.phase ? "font-bold text-[var(--island-text)]" : "text-[var(--island-muted)] hover:text-white"
            }`}
          >
            {t.label}
          </button>
        ))}
        <span className="ml-auto text-[var(--island-muted)]" title="Work sessions completed">
          {focus.completedWork} done
        </span>
      </div>

      <div className="flex items-center justify-center gap-7">
        {idle ? (
          <>
            <RoundButton label="One minute less" onClick={() => send({ type: "adjust", phase: focus.phase, delta: -1 })}>
              <Minus size={18} aria-hidden />
            </RoundButton>
            <p className="flex items-end gap-1.5 leading-none">
              <span className="font-clock text-[3.6rem] font-[200] tabular-nums tracking-[-0.03em] text-[var(--island-text)]">{minutes}</span>
              <span className="mb-1.5 text-[0.9rem] font-semibold text-[var(--island-muted)]">min</span>
            </p>
            <RoundButton label="One minute more" onClick={() => send({ type: "adjust", phase: focus.phase, delta: 1 })}>
              <Plus size={18} aria-hidden />
            </RoundButton>
          </>
        ) : (
          <p className="font-clock text-[3.6rem] font-[200] leading-none tabular-nums tracking-[-0.03em] text-[var(--island-text)]">
            {formatClock(remaining)}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2">
        <div role="radiogroup" aria-label="Timer mode" className="flex items-center gap-3 text-[0.8rem]">
          {(["pomodoro", "zen"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={focus.mode === m}
              onClick={() => send({ type: "mode", mode: m })}
              className={focus.mode === m ? "font-bold text-[var(--island-text)]" : "text-[var(--island-muted)] hover:text-white"}
            >
              {m === "pomodoro" ? "Pomodoro" : "Zen"}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1">
          {!idle && (
            <RoundButton label="Reset timer" small onClick={() => send({ type: "reset" })}>
              <RotateCcw size={15} aria-hidden />
            </RoundButton>
          )}
          {focus.running && (
            <RoundButton label="Skip to next phase" small onClick={() => send({ type: "skip" })}>
              <SkipForward size={15} aria-hidden />
            </RoundButton>
          )}
          <button
            type="button"
            aria-label={focus.running ? "Pause" : "Start"}
            onClick={() => send({ type: focus.running ? "pause" : "start" })}
            className="grid h-9 w-9 place-items-center rounded-full bg-white text-black transition-transform duration-150 active:scale-90"
          >
            {focus.running ? <Pause size={16} fill="currentColor" aria-hidden /> : <Play size={16} fill="currentColor" className="ml-0.5" aria-hidden />}
          </button>
        </div>
      </div>
    </div>
  );
}

function lengthOf(phase: FocusPhase, l: { workMin: number; shortMin: number; longMin: number }) {
  return phase === "work" ? l.workMin : phase === "short-break" ? l.shortMin : l.longMin;
}

function RoundButton({
  children,
  label,
  onClick,
  small,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
  small?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`grid place-items-center rounded-full text-[var(--island-text)] transition-[background-color,transform] duration-150 hover:bg-white/10 active:scale-90 ${
        small ? "h-8 w-8" : "h-10 w-10"
      }`}
    >
      {children}
    </button>
  );
}
