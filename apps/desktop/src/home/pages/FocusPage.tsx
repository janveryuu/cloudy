import { Minus, Pause, Play, Plus, RotateCcw, SkipForward } from "lucide-react";
import { formatClock, PHASE_LABEL, useFocus, useRemaining, type FocusPhase } from "../../lib/focus";
import { Card, CardTitle, PageHeader, Segmented } from "../ui";

const PHASES: FocusPhase[] = ["work", "short-break", "long-break"];

export function FocusPage() {
  const [focus, send] = useFocus();
  const remaining = useRemaining(focus);
  const total =
    (focus.phase === "work" ? focus.lengths.workMin : focus.phase === "short-break" ? focus.lengths.shortMin : focus.lengths.longMin) * 60_000;
  const pct = focus.mode === "zen" ? 0 : Math.max(0, Math.min(1, 1 - remaining / Math.max(1, total)));
  const R = 118;
  const C = 2 * Math.PI * R;

  return (
    <div className="mx-auto max-w-[1080px]">
      <PageHeader eyebrow="Focus" title="Deep work, gentle breaks" body="Your pet settles down while you focus and the island shows the countdown. Finishing a session earns XP." />
      <div className="grid grid-cols-12 gap-4">
        <Card className="col-span-12 flex flex-col items-center py-8 @3xl:col-span-7" labelledBy="timer-h">
          <h2 id="timer-h" className="sr-only">
            Timer
          </h2>
          <Segmented
            label="Timer style"
            value={focus.mode}
            onChange={(mode) => send({ type: "mode", mode })}
            options={[
              { id: "pomodoro", label: "Pomodoro" },
              { id: "zen", label: "Zen (count up)" },
            ]}
          />
          <div className="relative mt-6 grid h-[280px] w-[280px] place-items-center">
            <svg viewBox="0 0 280 280" className="absolute inset-0 -rotate-90" aria-hidden>
              <defs>
                <linearGradient id="focus-ring" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.7" />
                  <stop offset="100%" stopColor="var(--accent)" />
                </linearGradient>
              </defs>
              <circle cx="140" cy="140" r={R} fill="none" stroke="var(--surface-2)" strokeWidth="14" />
              <circle
                cx="140"
                cy="140"
                r={R}
                fill="none"
                stroke="url(#focus-ring)"
                strokeWidth="14"
                strokeLinecap="round"
                strokeDasharray={C}
                strokeDashoffset={C * (1 - pct)}
                style={{ transition: "stroke-dashoffset 400ms linear" }}
              />
            </svg>
            <div className="text-center">
              <p className="text-[0.86rem] font-bold text-muted">{focus.mode === "zen" ? "Zen" : PHASE_LABEL[focus.phase]}</p>
              <p className="font-clock text-[3.6rem] font-extrabold leading-none tabular-nums tracking-[-0.04em]" aria-live="off">
                {formatClock(remaining)}
              </p>
              <p className="mt-2 text-[0.8rem] text-muted">{focus.completedWork} done today</p>
            </div>
          </div>
          <div className="mt-6 flex items-center gap-3">
            <button type="button" onClick={() => send({ type: "reset" })} aria-label="Reset" title="Reset" className="btn-ghost grid h-12 w-12 place-items-center rounded-full">
              <RotateCcw size={18} aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => send({ type: focus.running ? "pause" : "start" })}
              className="btn-accent flex h-14 min-w-[150px] items-center justify-center gap-2 rounded-full px-6 text-[1rem] font-extrabold"
            >
              {focus.running ? <Pause size={20} aria-hidden /> : <Play size={20} aria-hidden />}
              {focus.running ? "Pause" : "Start"}
            </button>
            <button type="button" onClick={() => send({ type: "skip" })} aria-label="Skip to next phase" title="Skip" className="btn-ghost grid h-12 w-12 place-items-center rounded-full">
              <SkipForward size={18} aria-hidden />
            </button>
          </div>
        </Card>

        <Card className="col-span-12 @3xl:col-span-5" labelledBy="lengths-h">
          <CardTitle id="lengths-h">Session lengths</CardTitle>
          <ul className="flex flex-col gap-2">
            {PHASES.map((p) => {
              const min = p === "work" ? focus.lengths.workMin : p === "short-break" ? focus.lengths.shortMin : focus.lengths.longMin;
              const on = focus.phase === p;
              return (
                <li key={p} className={`flex items-center gap-3 rounded-[14px] px-3.5 py-3 ${on ? "nav-active" : "bg-surface-2"}`}>
                  <button type="button" onClick={() => send({ type: "select", phase: p })} className="min-w-0 flex-1 text-left">
                    <span className="block text-[0.9rem] font-extrabold">{PHASE_LABEL[p]}</span>
                    <span className="block text-[0.76rem] text-muted">{on ? "Current" : "Switch to this"}</span>
                  </button>
                  <button type="button" aria-label={`Shorter ${PHASE_LABEL[p]}`} onClick={() => send({ type: "adjust", phase: p, delta: -5 })} className="btn-ghost grid h-8 w-8 place-items-center rounded-full">
                    <Minus size={14} aria-hidden />
                  </button>
                  <span className="w-16 text-center text-[0.9rem] font-extrabold tabular-nums">{min} min</span>
                  <button type="button" aria-label={`Longer ${PHASE_LABEL[p]}`} onClick={() => send({ type: "adjust", phase: p, delta: 5 })} className="btn-ghost grid h-8 w-8 place-items-center rounded-full">
                    <Plus size={14} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-[0.78rem] leading-snug text-muted">
            A long break comes after every {focus.lengths.sessionsBeforeLong} focus sessions.
          </p>
        </Card>
      </div>
    </div>
  );
}
