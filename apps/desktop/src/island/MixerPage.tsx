import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type WheelEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Mic, MicOff, Volume2, VolumeX } from "lucide-react";
import { isTauri } from "../lib/agents";
import { friendly } from "../lib/errors";
import { useIcon } from "../dock/useDock";

interface AppVolume {
  pid: number;
  pids: number[];
  name: string;
  exe: string;
  volume: number;
  muted: boolean;
}

interface MixerState {
  device: string;
  master: number;
  muted: boolean;
  micMuted: boolean | null;
  apps: AppVolume[];
}

type Change =
  | { target: "master"; volume?: number; muted?: boolean }
  | { target: "app"; pids: number[]; volume?: number; muted?: boolean }
  | { target: "mic"; muted: boolean };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function useMixer() {
  const [state, setState] = useState<MixerState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(0);

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const load = () => {
      // Skip polling while the user is dragging a control.
      if (performance.now() < busy.current) return;
      invoke<MixerState>("mixer_state")
        .then((s) => {
          if (!alive) return;
          setState(s);
          setError(null);
        })
        .catch((e: unknown) => alive && setError(friendly(e)));
    };
    load();
    const id = window.setInterval(load, 1500);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  const lastSend = useRef(0);
  const pending = useRef<Change | null>(null);
  const flush = useCallback(() => {
    const c = pending.current;
    pending.current = null;
    if (!c || !isTauri()) return;
    invoke<MixerState>("mixer_set", { change: c })
      .then(setState)
      .catch((e: unknown) => setError(friendly(e)));
  }, []);

  /** Optimistic update; volume drags are throttled to ~25 sends per second. */
  const change = useCallback(
    (c: Change, immediate = false) => {
      busy.current = performance.now() + 800;
      setState((s) => {
        if (!s) return s;
        if (c.target === "master") return { ...s, master: c.volume ?? s.master, muted: c.muted ?? s.muted };
        if (c.target === "mic") return { ...s, micMuted: c.muted };
        return {
          ...s,
          apps: s.apps.map((a) => (a.pids.join() === c.pids.join() ? { ...a, volume: c.volume ?? a.volume, muted: c.muted ?? a.muted } : a)),
        };
      });
      pending.current = c;
      const now = performance.now();
      if (immediate || now - lastSend.current > 40) {
        lastSend.current = now;
        flush();
      } else {
        window.setTimeout(flush, 45);
      }
    },
    [flush],
  );

  return { state, error, change };
}

export function MixerPage() {
  const { state, error, change } = useMixer();

  if (!state) {
    return (
      <div className="flex h-full items-center text-[0.85rem] text-[var(--island-muted)]">
        {error ?? <span className="h-3 w-40 animate-pulse rounded-full bg-fg/10" aria-label="Loading" />}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center justify-end gap-2 text-[0.78rem] text-[var(--island-muted)]">
        <span className="truncate">{state.device}</span>
        <ToggleIcon
          label={state.muted ? "Unmute speakers" : "Mute speakers"}
          on={!state.muted}
          onClick={() => change({ target: "master", muted: !state.muted }, true)}
        >
          {state.muted ? <VolumeX size={15} aria-hidden /> : <Volume2 size={15} aria-hidden />}
        </ToggleIcon>
        {state.micMuted !== null && (
          <ToggleIcon
            label={state.micMuted ? "Unmute microphone" : "Mute microphone"}
            on={!state.micMuted}
            onClick={() => change({ target: "mic", muted: !state.micMuted }, true)}
          >
            {state.micMuted ? <MicOff size={15} aria-hidden /> : <Mic size={15} aria-hidden />}
          </ToggleIcon>
        )}
      </div>
      <div className="flex min-h-0 flex-1 items-stretch gap-3">
        <Dial value={state.master} muted={state.muted} onChange={(v) => change({ target: "master", volume: v })} />
        <div className="w-px self-stretch bg-fg/10" aria-hidden />
        <div className="flex min-w-0 flex-1 items-stretch gap-2 overflow-x-auto">
          {state.apps.length === 0 && (
            <p className="self-center text-[0.8rem] text-[var(--island-muted)]">No apps are playing sound.</p>
          )}
          {state.apps.map((a) => (
            <VerticalSlider
              key={a.exe}
              label={a.name}
              exe={a.exe}
              value={a.volume}
              muted={a.muted}
              onChange={(v) => change({ target: "app", pids: a.pids, volume: v })}
              onToggleMute={() => change({ target: "app", pids: a.pids, muted: !a.muted }, true)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function ToggleIcon({ children, label, on, onClick }: { children: ReactNode; label: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={!on}
      onClick={onClick}
      className={`grid h-7 w-7 place-items-center rounded-full transition-[background-color,color,transform] duration-150 hover:bg-fg/10 active:scale-90 ${
        on ? "text-fg" : "text-[#ff6b7a]"
      }`}
    >
      {children}
    </button>
  );
}

/** Round master volume knob: drag up/down or scroll. */
function Dial({ value, muted, onChange }: { value: number; muted: boolean; onChange: (v: number) => void }) {
  const start = useRef<{ y: number; v: number } | null>(null);
  const ticks = 28;
  const angle = -135 + value * 270;

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { y: e.clientY, v: value };
  };
  const onMove = (e: ReactPointerEvent) => {
    if (!start.current) return;
    onChange(clamp01(start.current.v + (start.current.y - e.clientY) / 120));
  };
  const onWheel = (e: WheelEvent) => {
    e.stopPropagation();
    onChange(clamp01(value - Math.sign(e.deltaY) * 0.04));
  };

  return (
    <div
      role="slider"
      aria-label="Master volume"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp" || e.key === "ArrowRight") onChange(clamp01(value + 0.05));
        if (e.key === "ArrowDown" || e.key === "ArrowLeft") onChange(clamp01(value - 0.05));
      }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={() => (start.current = null)}
      onWheel={onWheel}
      className="relative grid w-[92px] shrink-0 cursor-ns-resize touch-none place-items-center"
    >
      <svg viewBox="-50 -50 100 100" className="h-[92px] w-[92px]" aria-hidden>
        {Array.from({ length: ticks }, (_, i) => {
          const t = i / (ticks - 1);
          const a = ((-135 + t * 270) * Math.PI) / 180;
          const lit = t <= value && !muted;
          return (
            <line
              key={i}
              x1={Math.sin(a) * 40}
              y1={-Math.cos(a) * 40}
              x2={Math.sin(a) * 46}
              y2={-Math.cos(a) * 46}
              stroke={lit ? "var(--island-text)" : "color-mix(in srgb, var(--island-text) 20%, transparent)"}
              strokeWidth={2.2}
              strokeLinecap="round"
            />
          );
        })}
        <circle r={32} fill="color-mix(in srgb, var(--island-text) 9%, var(--island-solid))" />
        <g transform={`rotate(${angle})`}>
          <line x1={0} y1={-14} x2={0} y2={-25} stroke="var(--island-text)" strokeWidth={3} strokeLinecap="round" />
        </g>
      </svg>
      <span className="pointer-events-none absolute bottom-0 text-[0.68rem] tabular-nums text-[var(--island-muted)]">
        {muted ? "Muted" : `${Math.round(value * 100)}%`}
      </span>
    </div>
  );
}

function VerticalSlider({
  label,
  exe,
  value,
  muted,
  onChange,
  onToggleMute,
}: {
  label: string;
  exe: string;
  value: number;
  muted: boolean;
  onChange: (v: number) => void;
  onToggleMute: () => void;
}) {
  const icon = useIcon(exe);
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const setFrom = (clientY: number) => {
    const el = track.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    onChange(clamp01(1 - (clientY - r.top) / r.height));
  };

  return (
    <div className="flex w-[46px] shrink-0 flex-col items-center gap-1">
      <div
        ref={track}
        role="slider"
        aria-label={`${label} volume`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value * 100)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") onChange(clamp01(value + 0.05));
          if (e.key === "ArrowDown") onChange(clamp01(value - 0.05));
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragging.current = true;
          setFrom(e.clientY);
        }}
        onPointerMove={(e) => dragging.current && setFrom(e.clientY)}
        onPointerUp={() => (dragging.current = false)}
        onWheel={(e) => {
          e.stopPropagation();
          onChange(clamp01(value - Math.sign(e.deltaY) * 0.05));
        }}
        className="relative w-[26px] flex-1 cursor-ns-resize touch-none overflow-hidden rounded-[8px] bg-fg/10"
      >
        <div
          className="absolute inset-x-0 bottom-0 rounded-[8px] transition-[height] duration-75"
          style={{ height: `${value * 100}%`, background: muted ? "color-mix(in srgb, var(--island-text) 25%, transparent)" : "var(--island-text)" }}
        />
      </div>
      <button
        type="button"
        onClick={onToggleMute}
        title={muted ? `Unmute ${label}` : `Mute ${label}`}
        aria-label={muted ? `Unmute ${label}` : `Mute ${label}`}
        className={`relative grid h-5 w-5 place-items-center rounded-[6px] text-[0.62rem] font-extrabold transition-[background-color,opacity,transform] active:scale-90 ${
          icon ? (muted ? "opacity-40" : "hover:bg-fg/15") : muted ? "bg-[#ff6b7a] text-[var(--island-solid)]" : "bg-fg/15 text-fg hover:bg-fg/25"
        }`}
      >
        {icon ? <img src={icon} alt="" className="h-[18px] w-[18px]" draggable={false} /> : label.slice(0, 1).toUpperCase()}
        {icon && muted && <VolumeX size={11} strokeWidth={3} className="absolute -bottom-1 -right-1 rounded-full bg-[#ff6b7a] p-[1px] text-white" aria-hidden />}
      </button>
      <span className="w-full truncate text-center text-[0.6rem] text-[var(--island-muted)]" title={label}>
        {label}
      </span>
    </div>
  );
}
