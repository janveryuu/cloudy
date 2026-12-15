import { useEffect, useState, type CSSProperties } from "react";
import { motion } from "motion/react";
import { Gamepad2, Loader2, ShieldCheck } from "lucide-react";
import { Gauge, islandUiVars, Sparkline, TweenNumber } from "../components/controls";
import { fpsColor, sessionClock, useSensorsHelper, type GameState } from "../lib/gamemode";
import { formatMb, heat, HEAT_COLOR, useSensors } from "../lib/sensors";
import { STAT_COLOR } from "../dock/panels/StatsPanel";

type Mode = "auto" | "on" | "off";

/**
 * Game mode: the frame rate big, with the last minute; CPU and GPU load and
 * temperatures; memory; how long you've played. Turns on by itself when a
 * game fills the screen (or by hand).
 */
export function GamePage({ game, fpsHistory, mode, setMode }: { game: GameState; fpsHistory: number[]; mode: Mode; setMode: (m: Mode) => void }) {
  const snap = useSensors("island-game");
  const helper = useSensorsHelper();
  const now = useTick(game.active);
  const gpu = snap?.gpu ?? null;
  const avg = fpsHistory.length ? fpsHistory.reduce((a, b) => a + b, 0) / fpsHistory.length : null;
  const min = fpsHistory.length ? Math.min(...fpsHistory) : null;

  return (
    <div className="flex h-full flex-col gap-2" style={islandUiVars as CSSProperties}>
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 place-items-center rounded-[9px]" style={{ background: game.active ? "var(--island-accent)" : "var(--ui-well)", color: game.active ? "#fff" : "var(--island-text)" }}>
          <Gamepad2 size={15} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.86rem] font-bold">{game.active ? game.app || "Game mode" : "No game running"}</p>
          <p className="text-[0.68rem] text-[var(--island-muted)]">
            {game.active ? `Playing ${sessionClock(game.since, now)} · popups held · Ctrl+Alt+G` : "Turns on by itself when a game fills the screen"}
          </p>
        </div>
        <div className="flex rounded-full bg-fg/[0.08] p-0.5" role="radiogroup" aria-label="Game mode" data-no-drag>
          {(["auto", "on", "off"] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              onClick={() => setMode(m)}
              className={`rounded-full px-2.5 py-1 text-[0.66rem] font-extrabold capitalize outline-none transition-colors ${mode === m ? "bg-[var(--island-accent)] text-white" : "text-[var(--island-muted)] hover:text-fg"}`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex w-[168px] shrink-0 flex-col rounded-[16px] bg-fg/[0.06] p-2.5">
          <p className="text-[0.62rem] font-bold uppercase tracking-[0.08em] text-[var(--island-muted)]">Frame rate</p>
          {helper.status?.running ? (
            <>
              <p className="mt-0.5 flex items-baseline gap-1 leading-none" style={{ color: fpsColor(game.fps) }}>
                <span className="font-clock text-[2.7rem] font-[300] tabular-nums">
                  <TweenNumber value={game.fps !== null ? Math.round(game.fps) : null} />
                </span>
                <span className="text-[0.72rem] font-bold">FPS</span>
              </p>
              <div className="mt-auto">
                <Sparkline data={fpsHistory} color={fpsColor(game.fps)} height={34} max={Math.max(60, ...fpsHistory, 1) * 1.1} />
                <p className="mt-1 flex justify-between text-[0.64rem] font-semibold tabular-nums text-[var(--island-muted)]">
                  <span>avg {avg !== null ? Math.round(avg) : "—"}</span>
                  <span>min {min !== null ? Math.round(min) : "—"}</span>
                </p>
              </div>
              {game.active && game.fps === null && <p className="text-[0.62rem] text-[var(--island-muted)]">Shows for DirectX games.</p>}
              {helper.status.running && !helper.status.cpuTemp && !helper.status.outdated && (
                <p className="text-[0.6rem] leading-snug text-[var(--island-muted)]">This PC's firmware doesn't report CPU temperature.</p>
              )}
              <span className="mt-1 flex gap-2 text-[0.6rem] font-bold" data-no-drag>
                {helper.status.outdated && (
                  <button type="button" onClick={() => void helper.install()} disabled={helper.busy} className="text-[var(--island-accent)] outline-none hover:underline disabled:opacity-60">
                    {helper.busy ? "Updating…" : "Update helper"}
                  </button>
                )}
                <button type="button" onClick={() => void helper.remove()} disabled={helper.busy} className="text-[var(--island-muted)] outline-none hover:text-fg hover:underline disabled:opacity-60">
                  Remove helper
                </button>
              </span>
              {helper.error && <p role="alert" className="text-[0.6rem] text-[#ff8a92]">{helper.error}</p>}
            </>
          ) : (
            <HelperCard helper={helper} />
          )}
        </div>

        <div className="grid min-w-0 flex-1 grid-cols-3 content-start justify-items-center gap-y-1">
          <Stat label="CPU" value={snap?.cpu ?? null} color={STAT_COLOR.cpu} sub={snap?.cpuTemp != null ? `${Math.round(snap.cpuTemp)}°C` : snap?.cpuMhz ? `${(snap.cpuMhz / 1000).toFixed(1)} GHz` : "—"} hot={snap?.cpuTemp ?? null} />
          <Stat label="GPU" value={gpu?.usage ?? null} color={STAT_COLOR.gpu} sub={gpu?.temp != null ? `${gpu.temp}°C` : "—"} hot={gpu?.temp ?? null} />
          <Stat label="RAM" value={snap?.ram ?? null} color={STAT_COLOR.ram} sub={snap ? `${snap.ramUsedGb.toFixed(1)} GB` : "—"} hot={null} />
          <p className="col-span-3 mt-1 flex w-full justify-between rounded-[12px] bg-fg/[0.06] px-3 py-1.5 text-[0.68rem] font-semibold tabular-nums">
            <span className="text-[var(--island-muted)]">Video memory</span>
            <span>{gpu?.vramUsedMb != null ? `${formatMb(gpu.vramUsedMb)}${gpu.vramTotalMb ? ` / ${formatMb(gpu.vramTotalMb)}` : ""}` : "—"}</span>
          </p>
          <p className="col-span-3 flex w-full justify-between rounded-[12px] bg-fg/[0.06] px-3 py-1.5 text-[0.68rem] font-semibold tabular-nums">
            <span className="text-[var(--island-muted)]">GPU power · clock</span>
            <span>{gpu?.powerW != null ? `${Math.round(gpu.powerW)} W` : "—"} · {gpu?.clockMhz != null ? `${gpu.clockMhz} MHz` : "—"}</span>
          </p>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, color, sub, hot }: { label: string; value: number | null; color: string; sub: string; hot: number | null }) {
  return (
    <div className="flex flex-col items-center">
      <Gauge value={value} color={color} size={62} stroke={6} label={`${label} ${value ?? "—"}%`}>
        <span className="flex flex-col items-center leading-none">
          <span className="text-[0.95rem] font-bold tabular-nums">
            <TweenNumber value={value} />
            <span className="text-[0.55rem] text-[var(--island-muted)]">%</span>
          </span>
          <span className="mt-0.5 text-[0.52rem] font-extrabold tracking-[0.08em]" style={{ color }}>
            {label}
          </span>
        </span>
      </Gauge>
      <span className="-mt-1 text-[0.66rem] font-bold tabular-nums" style={{ color: hot !== null ? HEAT_COLOR[heat(hot, 75, 88)] : "var(--island-muted)" }}>
        {sub}
      </span>
    </div>
  );
}

function HelperCard({ helper }: { helper: ReturnType<typeof useSensorsHelper> }) {
  return (
    <div className="mt-1 flex flex-1 flex-col" data-no-drag>
      <p className="text-[0.74rem] font-bold leading-snug">See FPS and CPU temperature</p>
      <p className="mt-0.5 text-[0.62rem] leading-snug text-[var(--island-muted)]">Windows only shares these with administrators. A tiny helper can read them for Cloudy; Windows asks you once.</p>
      <motion.button
        type="button"
        onClick={() => void helper.install()}
        disabled={helper.busy}
        whileTap={{ scale: 0.95 }}
        className="mt-auto flex h-7 items-center justify-center gap-1 rounded-full bg-[var(--island-accent)] text-[0.68rem] font-extrabold text-white outline-none disabled:opacity-60"
      >
        {helper.busy ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <ShieldCheck size={12} aria-hidden />}
        {helper.busy ? "Waiting for Windows…" : helper.status?.installed ? "Start helper" : "Turn on"}
      </motion.button>
      {helper.error && (
        <p role="alert" className="mt-1 text-[0.6rem] text-[#ff8a92]">
          {helper.error}
        </p>
      )}
    </div>
  );
}

function useTick(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [on]);
  return now;
}

/** The pill while a game runs: frame rate, CPU and GPU (temperature when known), and the time. */
export function GameHud({ game }: { game: GameState }) {
  const snap = useSensors("island-hud");
  const now = useTick(true);
  const time = new Date(now).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const gpu = snap?.gpu ?? null;
  const seg = (label: string, value: string, color?: string) => (
    <span className="flex items-baseline gap-1">
      <span className="text-[0.56rem] font-extrabold tracking-[0.08em] text-[var(--island-muted)]">{label}</span>
      <span className="tabular-nums" style={{ color }}>
        {value}
      </span>
    </span>
  );
  return (
    <div className="flex h-full w-full items-center justify-between gap-3 px-4 text-[0.78rem] font-bold text-[var(--island-text)]" role="status" aria-label="Game mode">
      {game.fps !== null ? seg("FPS", `${Math.round(game.fps)}`, fpsColor(game.fps)) : <Gamepad2 size={15} className="text-[var(--island-accent)]" aria-hidden />}
      {seg("CPU", snap ? (snap.cpuTemp != null ? `${Math.round(snap.cpuTemp)}° ${snap.cpu}%` : `${snap.cpu}%`) : "—", snap?.cpuTemp != null ? HEAT_COLOR[heat(snap.cpuTemp, 80, 92)] : undefined)}
      {seg("GPU", gpu ? `${gpu.temp != null ? `${gpu.temp}° ` : ""}${gpu.usage ?? 0}%` : "—", gpu?.temp != null ? HEAT_COLOR[heat(gpu.temp, 78, 87)] : undefined)}
      <span className="tabular-nums text-[var(--island-muted)]">{time}</span>
    </div>
  );
}
