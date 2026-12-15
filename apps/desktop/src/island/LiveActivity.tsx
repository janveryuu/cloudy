import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Cpu, MemoryStick, Timer } from "lucide-react";
import { LivePet, usePetController, type ClassicLook, type PetKind } from "@cloudy/pet-rig";
import { AgentMark } from "../components/AgentCards";
import { useDockStats, useMinuteClock } from "../dock/useDock";
import { useSettings } from "../lib/settings";
import { AGENT_LABEL, type AgentSession, type AgentSnapshot, type PetFocus } from "../lib/agents";
import { formatClock, useRemaining, type FocusState } from "../lib/focus";
import type { MediaState } from "../lib/media";
import type { Popup } from "./popups";
import { PopupView } from "./PopupViews";
import { WeatherGlyph } from "../components/weather/WeatherGlyph";
import { dayPart, describe, temp, unitFor, useWeather } from "../lib/weather";

export type Activity =
  | { kind: "popup"; popup: Popup }
  | { kind: "needs-you"; focus: PetFocus }
  | { kind: "focus"; state: FocusState }
  | { kind: "working"; focus: PetFocus; session: AgentSession | null }
  | { kind: "done"; focus: PetFocus; session: AgentSession | null }
  | { kind: "music"; media: MediaState }
  | { kind: "none" };

/** What the collapsed pill shows, most urgent first. An urgent popup (volume HUD, mic) beats everything. */
export function pickActivity(snapshot: AgentSnapshot, focus: FocusState, media: MediaState, popup: Popup | null = null): Activity {
  if (popup && popup.priority === 2) return { kind: "popup", popup };
  const session = (f: PetFocus) => snapshot.sessions.find((s) => s.id === f.sessionId && s.agent === f.agent) ?? null;
  const needs = snapshot.focus.find((f) => f.status === "needs-you");
  if (needs) return { kind: "needs-you", focus: needs };
  if (popup) return { kind: "popup", popup };
  if (focus.running) return { kind: "focus", state: focus };
  const done = snapshot.focus.find((f) => f.status === "done");
  if (done) return { kind: "done", focus: done, session: session(done) };
  const working = snapshot.focus.find((f) => f.workingCount > 0);
  if (working) return { kind: "working", focus: working, session: session(working) };
  if (media.available && media.playing && media.title) return { kind: "music", media };
  return { kind: "none" };
}

/** Agent tool name → what the user sees ("Edit" → "Editing"). */
export function stepLabel(tool: string | null | undefined): string {
  const t = (tool ?? "").toLowerCase();
  if (!t) return "Thinking";
  if (/(edit|write|patch|apply|replace)/.test(t)) return "Editing";
  if (/(bash|shell|exec|command|run|powershell|terminal)/.test(t)) return "Running a command";
  if (/(read|view|open|cat)/.test(t)) return "Reading";
  if (/(grep|glob|search|find|ls|list)/.test(t)) return "Searching";
  if (/(web|fetch|browse|url)/.test(t)) return "Browsing";
  if (/(task|agent|delegate|spawn)/.test(t)) return "Delegating";
  if (/(todo|plan)/.test(t)) return "Planning";
  return "Working";
}

/** Short elapsed time: "42s", "4m", "1h 05m". */
export function shortElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

// When each session started its current run of work (UTC ms), kept across pill re-mounts.
const workStart = new Map<string, number>();
const workEnd = new Map<string, number>();

function useWorkClock(key: string, working: boolean): number | null {
  const [elapsed, setElapsed] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => {
      // A new run after a finished one starts the clock again.
      if (working && (!workStart.has(key) || workEnd.has(key))) {
        workStart.set(key, Date.now());
        workEnd.delete(key);
      }
      if (!working && workStart.has(key) && !workEnd.has(key)) workEnd.set(key, Date.now());
      const start = workStart.get(key);
      setElapsed(start === undefined ? null : (workEnd.get(key) ?? Date.now()) - start);
    };
    tick();
    if (!working) return;
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [key, working]);
  return elapsed;
}

export interface PillPet {
  kind: PetKind;
  classic: ClassicLook | string;
}

export interface PopupState {
  until: number | null;
  left: number;
  paused: boolean;
  onShelf: (paths: string[]) => void;
  dismiss: () => void;
}

export function LiveActivity({ activity, pet, popup, lyric = null }: { activity: Activity; pet: PillPet | null; popup: PopupState; lyric?: string | null }) {
  switch (activity.kind) {
    case "popup":
      return <PopupView popup={activity.popup} until={popup.until} left={popup.left} paused={popup.paused} ctx={{ onShelf: popup.onShelf, dismiss: popup.dismiss }} />;
    case "needs-you":
      return (
        <Row>
          <AgentFace focus={activity.focus} pet={pet} />
          <span className="truncate">{AGENT_LABEL[activity.focus.agent]} needs you</span>
          <span className="ml-auto h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#ff4d5e]" aria-hidden />
        </Row>
      );
    case "focus":
      return <FocusRow state={activity.state} />;
    case "done":
      return <DoneRow focus={activity.focus} pet={pet} />;
    case "working":
      return <WorkingRow focus={activity.focus} session={activity.session} pet={pet} />;
    case "music":
      return lyric !== null ? (
        <LyricRow media={activity.media} line={lyric} />
      ) : (
        <Row>
          {activity.media.artwork ? (
            <img src={activity.media.artwork} alt="" className="h-5 w-5 shrink-0 rounded-[5px] object-cover" draggable={false} />
          ) : null}
          <span className="truncate">{activity.media.title}</span>
          <WorkingBars />
        </Row>
      );
    default:
      return <IdleRow pet={pet} />;
  }
}

/** Now playing with lyrics: the art, and the line being sung rolling up as the song goes. */
function LyricRow({ media, line }: { media: MediaState; line: string }) {
  return (
    <div className="flex h-full w-full items-center gap-2.5 px-3 text-[0.8rem] font-bold text-[var(--island-text)]">
      {media.artwork ? (
        <img src={media.artwork} alt="" className="h-6 w-6 shrink-0 rounded-[6px] object-cover" draggable={false} />
      ) : (
        <span className="h-6 w-6 shrink-0 rounded-[6px] bg-fg/15" />
      )}
      <span className="relative h-full min-w-0 flex-1 overflow-hidden">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={line || media.title}
            className="absolute inset-0 flex items-center"
            initial={{ y: 16, opacity: 0, filter: "blur(3px)" }}
            animate={{ y: 0, opacity: 1, filter: "blur(0px)" }}
            exit={{ y: -16, opacity: 0, filter: "blur(3px)" }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
          >
            <span className="truncate">{line || <span className="text-[var(--island-muted)]">{media.title}</span>}</span>
          </motion.span>
        </AnimatePresence>
      </span>
      <WorkingBars />
    </div>
  );
}

function WorkingRow({ focus, session, pet }: { focus: PetFocus; session: AgentSession | null; pet: PillPet | null }) {
  const elapsed = useWorkClock(`${focus.agent}:${focus.sessionId ?? ""}`, true);
  const name = focus.project ?? AGENT_LABEL[focus.agent];
  return (
    <Row>
      <AgentFace focus={focus} pet={pet} />
      <span className="flex min-w-0 flex-col leading-[1.05]">
        <span className="truncate">{name}</span>
        <motion.span
          key={stepLabel(session?.lastTool)}
          initial={{ opacity: 0, y: 3 }}
          animate={{ opacity: 1, y: 0 }}
          className="truncate text-[0.62rem] font-medium text-[var(--island-muted)]"
        >
          {stepLabel(session?.lastTool)}
        </motion.span>
      </span>
      {elapsed !== null && <span className="ml-auto shrink-0 text-[0.7rem] tabular-nums text-[var(--island-muted)]">{shortElapsed(elapsed)}</span>}
      <WorkingBars className={elapsed !== null ? "ml-1" : "ml-auto"} />
    </Row>
  );
}

function DoneRow({ focus, pet }: { focus: PetFocus; pet: PillPet | null }) {
  const elapsed = useWorkClock(`${focus.agent}:${focus.sessionId ?? ""}`, false);
  return (
    <Row>
      <AgentFace focus={focus} pet={pet} />
      <span className="truncate">
        {focus.project ?? AGENT_LABEL[focus.agent]} is done{elapsed !== null && elapsed > 1000 ? ` · ${shortElapsed(elapsed)}` : ""}
      </span>
      <motion.span
        className="relative ml-auto grid h-4 w-4 shrink-0 place-items-center rounded-full bg-[#3ccf7a] text-white"
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ type: "spring", stiffness: 600, damping: 18, delay: 0.1 }}
        aria-hidden
      >
        <Check size={11} strokeWidth={3.4} />
        {/* A small burst of sparks as the check lands. */}
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <motion.span
            key={i}
            className="absolute h-1 w-1 rounded-full bg-[#3ccf7a]"
            initial={{ x: 0, y: 0, opacity: 1 }}
            animate={{ x: Math.cos((i / 6) * Math.PI * 2) * 12, y: Math.sin((i / 6) * Math.PI * 2) * 12, opacity: 0 }}
            transition={{ duration: 0.55, ease: "easeOut", delay: 0.15 }}
          />
        ))}
      </motion.span>
    </Row>
  );
}

/** The user's pet when it's on, peeking up from the pill's edge; else the agent's logo. */
function AgentFace({ focus, pet }: { focus: PetFocus; pet: PillPet | null }) {
  if (!pet) return <AgentMark agent={focus.agent} size={16} />;
  return (
    <span className="relative -ml-1 h-6 w-6 shrink-0">
      <PeekPet pet={pet} focus={focus} />
      <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-[var(--island-solid)] p-[1px]">
        <AgentMark agent={focus.agent} size={10} />
      </span>
    </span>
  );
}

function PeekPet({ pet, focus, paused = false }: { pet: PillPet; focus: PetFocus | null; paused?: boolean }) {
  const engine = usePetController({ agentStatus: focus?.status ?? "idle", effort: focus?.effort ?? "medium" });
  return (
    <motion.span
      className="absolute inset-0 grid place-items-center overflow-hidden"
      initial={{ y: 14, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ type: "spring", stiffness: 420, damping: 22 }}
    >
      <LivePet engine={engine} paused={paused} size={24} portrait kind={pet.kind} classic={pet.classic} title="" />
    </motion.span>
  );
}

/**
 * Nothing live: the clock (and, with the Cloudy dock on, CPU and memory),
 * which the macOS-style dock leaves to the island.
 */
function IdleRow({ pet }: { pet: PillPet | null }) {
  const [settings] = useSettings();
  const stats = useDockStats();
  const now = useMinuteClock();
  const day = now.toLocaleDateString(undefined, { weekday: "short" });
  const time = now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  // The full bar shows its own clock and stats; the icons-only dock leaves them to the island.
  const iconsOnly = settings["dock.layout"] === "mac" || (settings["dock.position"] ?? "bottom") !== "bottom";
  const showStats = settings["dock.enabled"] === "1" && iconsOnly && stats;
  const w = useWeather();
  const f = w.forecast;
  const weather = f ? { sky: describe(f.current.code).sky, label: describe(f.current.code).label, night: dayPart(f) === "night", temp: `${temp(f.current.temp, unitFor(settings["weather.units"]))}°` } : null;
  return (
    <Row>
      {pet && (
        <span className="relative -ml-1 h-6 w-6 shrink-0 opacity-90">
          <PeekPet pet={pet} focus={null} paused />
        </span>
      )}
      <span className="truncate tabular-nums">
        <span className="text-[var(--island-muted)]">{day}</span> {time}
      </span>
      {weather && (
        <span className={`${showStats ? "" : "ml-auto"} flex shrink-0 items-center gap-1 tabular-nums`} aria-label={`${weather.label}, ${weather.temp}`}>
          <WeatherGlyph sky={weather.sky} night={weather.night} size={17} />
          {weather.temp}
        </span>
      )}
      {showStats && (
        <span className={`${weather ? "" : "ml-auto"} flex shrink-0 items-center gap-2 tabular-nums text-[var(--island-muted)]`} aria-label={`CPU ${stats.cpu}%, memory ${stats.ram}%`}>
          <span className="flex items-center gap-0.5">
            <Cpu size={11} aria-hidden />
            {stats.cpu}%
          </span>
          <span className="flex items-center gap-0.5">
            <MemoryStick size={11} aria-hidden />
            {stats.ram}%
          </span>
        </span>
      )}
    </Row>
  );
}

function FocusRow({ state }: { state: FocusState }) {
  const remaining = useRemaining(state);
  return (
    <Row>
      <Timer size={15} className="shrink-0 text-[#ff9a5c]" aria-hidden />
      <span>{state.phase === "work" ? "Focus" : "Break"}</span>
      <span className="ml-auto tabular-nums">{formatClock(remaining)}</span>
    </Row>
  );
}

function Row({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full w-full items-center gap-2 px-3.5 text-[0.78rem] font-semibold text-[var(--island-text)]">
      {children}
    </div>
  );
}

function WorkingBars({ className = "ml-auto" }: { className?: string }) {
  return (
    <span className={`${className} flex h-3 shrink-0 items-end gap-[2px]`} aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          className="island-eq w-[2.5px] rounded-full bg-fg"
          style={{ animationDelay: `${i * -0.17}s` }}
        />
      ))}
    </span>
  );
}
