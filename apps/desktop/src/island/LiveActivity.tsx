import type { ReactNode } from "react";
import { Cpu, MemoryStick, Timer } from "lucide-react";
import { useSettings } from "../lib/settings";
import { useDockStats, useMinuteClock } from "../dock/useDock";
import { AgentMark } from "../components/AgentCards";
import { AGENT_LABEL, type AgentSnapshot, type PetFocus } from "../lib/agents";
import { formatClock, useRemaining, type FocusState } from "../lib/focus";
import type { MediaState } from "../lib/media";

export type Activity =
  | { kind: "needs-you"; focus: PetFocus }
  | { kind: "focus"; state: FocusState }
  | { kind: "working"; focus: PetFocus }
  | { kind: "done"; focus: PetFocus }
  | { kind: "music"; media: MediaState }
  | { kind: "none" };

/** What the collapsed pill shows, most urgent first. */
export function pickActivity(snapshot: AgentSnapshot, focus: FocusState, media: MediaState): Activity {
  const needs = snapshot.focus.find((f) => f.status === "needs-you");
  if (needs) return { kind: "needs-you", focus: needs };
  if (focus.running) return { kind: "focus", state: focus };
  const done = snapshot.focus.find((f) => f.status === "done");
  if (done) return { kind: "done", focus: done };
  const working = snapshot.focus.find((f) => f.workingCount > 0);
  if (working) return { kind: "working", focus: working };
  if (media.available && media.playing && media.title) return { kind: "music", media };
  return { kind: "none" };
}

export function LiveActivity({ activity }: { activity: Activity }) {
  switch (activity.kind) {
    case "needs-you":
      return (
        <Row>
          <AgentMark agent={activity.focus.agent} size={16} />
          <span className="truncate">{AGENT_LABEL[activity.focus.agent]} needs you</span>
          <span className="ml-auto h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#ff4d5e]" aria-hidden />
        </Row>
      );
    case "focus":
      return <FocusRow state={activity.state} />;
    case "done":
      return (
        <Row>
          <AgentMark agent={activity.focus.agent} size={16} />
          <span className="truncate">{activity.focus.project ?? AGENT_LABEL[activity.focus.agent]} is done</span>
          <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-[#3ccf7a]" aria-hidden />
        </Row>
      );
    case "working":
      return (
        <Row>
          <AgentMark agent={activity.focus.agent} size={16} />
          <span className="truncate">{activity.focus.project ?? AGENT_LABEL[activity.focus.agent]}</span>
          <WorkingBars />
        </Row>
      );
    case "music":
      return (
        <Row>
          {activity.media.artwork ? (
            <img src={activity.media.artwork} alt="" className="h-5 w-5 shrink-0 rounded-[5px] object-cover" draggable={false} />
          ) : null}
          <span className="truncate">{activity.media.title}</span>
          <WorkingBars />
        </Row>
      );
    default:
      return <IdleRow />;
  }
}

/**
 * Nothing live: the clock (and, with the Cloudy dock on, CPU and memory),
 * which the macOS-style dock leaves to the island.
 */
function IdleRow() {
  const [settings] = useSettings();
  const stats = useDockStats();
  const now = useMinuteClock();
  const day = now.toLocaleDateString(undefined, { weekday: "short" });
  const time = now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const showStats = settings["dock.enabled"] === "1" && stats;
  return (
    <Row>
      <span className="truncate tabular-nums">
        <span className="text-[var(--island-muted)]">{day}</span> {time}
      </span>
      {showStats && (
        <span className="ml-auto flex shrink-0 items-center gap-2 tabular-nums text-[var(--island-muted)]" aria-label={`CPU ${stats.cpu}%, memory ${stats.ram}%`}>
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

function WorkingBars() {
  return (
    <span className="ml-auto flex h-3 shrink-0 items-end gap-[2px]" aria-hidden>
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
