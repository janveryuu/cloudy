import { memo, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Cable, ChevronUp, Cpu, Gpu, MemoryStick, Pause, Play, Search, SkipBack, SkipForward, Volume, Volume1, Volume2, VolumeX, Wifi, WifiOff } from "lucide-react";
import { isRtl, useLang, useT } from "../lib/i18n";
import { useLivePosition, type MediaCommand, type MediaState } from "../lib/media";
import { useMinuteClock, type DockStats } from "./useDock";
import { WeatherGlyph } from "../components/weather/WeatherGlyph";
import { dayPart, describe, temp, unitFor, useWeather } from "../lib/weather";

// ------------------------------------------------------------------ search

export const SearchField = memo(function SearchField({ onOpen, label }: { onOpen: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="dock-well flex h-9 w-[176px] shrink-0 items-center gap-2 px-3 text-start outline-none hover:brightness-[0.98] focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
    >
      <Search size={14} strokeWidth={2.2} aria-hidden style={{ color: "var(--d-muted)" }} />
      <span className="text-[12.5px]" style={{ color: "var(--d-muted)" }}>
        {label}
      </span>
    </button>
  );
});

export function useArtTint(art: string | null): [number, number, number] | null {
  const [tint, setTint] = useState<[number, number, number] | null>(null);
  useEffect(() => {
    if (!art) return;
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (!alive) return;
      const c = document.createElement("canvas");
      c.width = 8;
      c.height = 8;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 8, 8);
      const d = ctx.getImageData(0, 0, 8, 8).data;
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        // Weight saturated pixels so the tint isn't always muddy grey.
        const mx = Math.max(d[i]!, d[i + 1]!, d[i + 2]!);
        const mn = Math.min(d[i]!, d[i + 1]!, d[i + 2]!);
        const w = 1 + ((mx - mn) / 255) * 3;
        r += d[i]! * w;
        g += d[i + 1]! * w;
        b += d[i + 2]! * w;
        n += w;
      }
      setTint([r / n, g / n, b / n]);
    };
    img.src = art;
    return () => {
      alive = false;
    };
  }, [art]);
  return art ? tint : null;
}

/** Deep, legible base colour from an art tint. */
export function tintToBase(t: [number, number, number] | null): string {
  if (!t) return "rgb(38 40 48)";
  const [r, g, b] = t;
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const k = l > 90 ? 90 / l : 1; // keep it dark enough for white text
  return `rgb(${Math.round(r * k * 0.85)} ${Math.round(g * k * 0.85)} ${Math.round(b * k * 0.85)})`;
}

interface MusicPillProps {
  media: MediaState;
  send: (c: MediaCommand) => void;
  /** Pointer pressed on the pill body (for drag-to-detach). */
  onBodyPointerDown?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  width?: number;
}

export const MusicPill = memo(function MusicPill({ media, send, onBodyPointerDown, width = 236 }: MusicPillProps) {
  const t = useT();
  const lang = useLang();
  const pos = useLivePosition(media);
  const tint = useArtTint(media.artwork);
  const base = tintToBase(tint);
  const progress = media.durationMs > 0 ? Math.min(1, pos / media.durationMs) : 0;
  const subtitle = media.artist || media.album || media.app;

  return (
    <div
      className="relative flex h-9 shrink-0 items-center overflow-hidden rounded-[12px] text-white"
      style={{ width, background: base, boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.14)" }}
      onPointerDown={onBodyPointerDown}
      data-own-menu
    >
      {media.artwork && (
        <img
          src={media.artwork}
          alt=""
          aria-hidden
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-70"
          style={{ filter: "blur(14px) saturate(1.3)", transform: "scale(1.5)" }}
        />
      )}
      <div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: `linear-gradient(${isRtl(lang) ? 270 : 90}deg, ${base} 0%, rgb(0 0 0 / 0.08) 70%, rgb(0 0 0 / 0.2) 100%)` }} />
      {media.artwork && (
        <img src={media.artwork} alt="" draggable={false} className="pointer-events-none relative ms-1.5 h-6 w-6 shrink-0 rounded-[6px] object-cover shadow-[0_1px_4px_rgb(0_0_0/0.35)]" />
      )}
      <div className="relative ms-2 min-w-0 flex-1">
        <p className="truncate text-[12px] font-semibold leading-[15px]" title={media.title}>
          {media.title || t("player.unknown")}
        </p>
        <p className="flex items-center gap-1.5 truncate text-[10.5px] leading-[13px] text-white/75">
          <span className="truncate">{subtitle}</span>
          {media.app && media.app !== subtitle && (
            <span className="shrink-0 rounded-[4px] bg-white/18 px-1 text-[9px] font-bold uppercase tracking-wide text-white/90">{media.app}</span>
          )}
        </p>
        <div aria-hidden className="absolute -bottom-[5px] left-0 right-1 h-[2px] overflow-hidden rounded-full bg-white/20">
          <div className="h-full rounded-full bg-white/85" style={{ width: `${progress * 100}%`, transition: "width 500ms linear" }} />
        </div>
      </div>
      <div className="relative me-1 flex shrink-0 items-center gap-0.5">
        <IconButton label={t("player.previous")} onClick={() => send({ type: "previous" })}>
          <SkipBack size={13} fill="currentColor" strokeWidth={0} aria-hidden />
        </IconButton>
        <button
          type="button"
          aria-label={media.playing ? t("player.pause") : t("player.play")}
          onClick={() => send({ type: "toggle" })}
          className="grid h-6 w-6 place-items-center rounded-full text-white outline-none transition-transform active:scale-90 focus-visible:shadow-[0_0_0_2px_white]"
          style={{ background: "#2f6bff", boxShadow: "0 2px 8px -2px rgb(47 107 255 / 0.7)" }}
        >
          {media.playing ? <Pause size={11} fill="currentColor" strokeWidth={0} aria-hidden /> : <Play size={11} fill="currentColor" strokeWidth={0} className="translate-x-[1px]" aria-hidden />}
        </button>
        <IconButton label={t("player.next")} onClick={() => send({ type: "next" })}>
          <SkipForward size={13} fill="currentColor" strokeWidth={0} aria-hidden />
        </IconButton>
      </div>
    </div>
  );
});

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="grid h-6 w-6 place-items-center rounded-full text-white/90 outline-none transition-[transform,background-color] hover:bg-white/15 active:scale-90 focus-visible:shadow-[0_0_0_2px_white]"
    >
      {children}
    </button>
  );
}

// ------------------------------------------------------------------- stats

type OpenAt = (x: number, y: number) => void;

function centre(e: React.MouseEvent<HTMLElement>): [number, number] {
  const r = e.currentTarget.getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2];
}

/**
 * CPU, GPU and memory pills (each opens the System popover on its own tab)
 * and the volume pill (click: volume popover; wheel: adjust; middle-click: mute).
 */
export const StatPills = memo(function StatPills({
  stats,
  colorful,
  onStats,
  onVolume,
}: {
  stats: DockStats | null;
  colorful: boolean;
  onStats: (tab: "cpu" | "gpu" | "ram", x: number, y: number) => void;
  onVolume: OpenAt;
}) {
  const t = useT();
  const wheelAt = useRef(0);
  const vol = stats?.volume ?? 0;
  const VolIcon = stats?.muted ? VolumeX : vol === 0 ? Volume : vol < 34 ? Volume1 : Volume2;
  return (
    <div className="flex shrink-0 items-center gap-1" data-own-menu>
      <Stat label={t("stats.cpu")} loading={t("loading")} icon={<Cpu size={14} strokeWidth={2.1} />} color={colorful ? "#3b82f6" : undefined} value={stats ? `${stats.cpu}%` : null} onOpen={(e) => onStats("cpu", ...centre(e))} />
      {(stats === null || stats.gpu !== null) && (
        <Stat label={t("stats.gpu")} loading={t("loading")} icon={<Gpu size={14} strokeWidth={2.1} />} color={colorful ? "#a855f7" : undefined} value={stats?.gpu != null ? `${stats.gpu}%` : null} onOpen={(e) => onStats("gpu", ...centre(e))} />
      )}
      <Stat label={t("stats.ram")} loading={t("loading")} icon={<MemoryStick size={14} strokeWidth={2.1} />} color={colorful ? "#22b36b" : undefined} value={stats ? `${stats.ram}%` : null} onOpen={(e) => onStats("ram", ...centre(e))} />
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={stats?.muted ? `${t("stats.volumeOpen")} · ${t("stats.off")}` : `${t("stats.volumeOpen")} · ${vol}%`}
        title={t("stats.volumeHint")}
        className="dock-well flex h-9 items-center gap-1.5 px-2.5 outline-none transition-[filter,transform] duration-150 hover:brightness-[0.97] active:scale-[0.97] focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
        onClick={(e) => onVolume(...centre(e))}
        onAuxClick={(e) => {
          if (e.button === 1) void invoke("dock_volume", { toggleMute: true }).catch(() => undefined);
        }}
        onWheel={(e) => {
          const now = performance.now();
          if (now - wheelAt.current < 40) return;
          wheelAt.current = now;
          void invoke("dock_volume", { delta: e.deltaY < 0 ? 0.02 : -0.02 }).catch(() => undefined);
        }}
      >
        <VolIcon size={14} strokeWidth={2.1} aria-hidden style={{ color: stats?.muted ? "#e5484d" : "var(--d-muted)" }} />
        <span className="dock-num inline-block min-w-[3ch] text-end text-[12px] font-semibold">{stats ? (stats.muted ? t("stats.off") : `${vol}%`) : "—"}</span>
      </button>
    </div>
  );
});

function Stat({ label, loading, icon, color, value, onOpen }: { label: string; loading: string; icon: React.ReactNode; color?: string; value: string | null; onOpen: (e: React.MouseEvent<HTMLElement>) => void }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`${label}: ${value ?? loading}`}
      onClick={onOpen}
      className="dock-well flex h-9 items-center gap-1.5 px-2.5 outline-none transition-[filter,transform] duration-150 hover:brightness-[0.97] active:scale-[0.97] focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
    >
      <span aria-hidden style={{ color: color ?? "var(--d-muted)" }}>
        {icon}
      </span>
      {value === null ? <span className="dock-skeleton inline-block h-3 w-[3ch]" /> : <span className="dock-num inline-block min-w-[3ch] text-end text-[12px] font-semibold">{value}</span>}
    </button>
  );
}

/** Wi-Fi strength beside the tray chevron; opens the tray popover (Wi-Fi on top). */
export function NetGlyph({ wifi, label, onOpen }: { wifi: { on: boolean; signal: number | null; wired: boolean } | null; label: string; onOpen: OpenAt }) {
  if (!wifi) return null;
  const level = wifi.signal === null ? 0 : wifi.signal > 75 ? 4 : wifi.signal > 50 ? 3 : wifi.signal > 25 ? 2 : 1;
  return (
    <button type="button" aria-label={label} title={label} data-own-menu onClick={(e) => onOpen(...centre(e))} className="dock-item w-7 shrink-0">
      {wifi.wired && wifi.signal === null ? (
        <Cable size={14} strokeWidth={2.2} aria-hidden style={{ color: "var(--d-muted)" }} />
      ) : !wifi.on || wifi.signal === null ? (
        <WifiOff size={14} strokeWidth={2.2} aria-hidden style={{ color: "var(--d-muted)" }} />
      ) : (
        <span className="relative grid place-items-center" aria-hidden>
          <Wifi size={15} strokeWidth={2.2} style={{ color: "var(--d-muted)", opacity: 0.3 }} />
          <Wifi size={15} strokeWidth={2.2} className="absolute" style={{ color: "var(--d-text)", clipPath: `inset(${(4 - level) * 22}% 0 0 0)` }} />
        </span>
      )}
    </button>
  );
}

// ------------------------------------------------------------------ weather

/** Weather on the bar: a little live icon and the temperature; opens the weather popover. */
export const WeatherChip = memo(function WeatherChip({ units, onOpen }: { units: string; onOpen: OpenAt }) {
  const t = useT();
  const w = useWeather();
  const [hover, setHover] = useState(false);
  const f = w.forecast;
  const info = f ? describe(f.current.code) : null;
  const unit = unitFor(units);
  const label = f && info ? t("weather.chip", { temp: `${temp(f.current.temp, unit)}°`, label: info.label }) : t("weather.setup");
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={label}
      title={f ? `${f.place.name} · ${info!.label}` : t("weather.setup")}
      data-own-menu
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onClick={(e) => onOpen(...centre(e))}
      className="dock-well flex h-9 shrink-0 items-center gap-1.5 ps-2 pe-2.5 outline-none transition-[filter,transform] duration-150 hover:brightness-[0.97] active:scale-[0.97] focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
    >
      {w.status === "loading" && !f ? (
        <span className="dock-skeleton inline-block h-5 w-10" />
      ) : (
        <>
          <WeatherGlyph sky={info?.sky ?? "partly"} night={f ? dayPart(f) === "night" : false} size={22} animated={hover} />
          <span className="dock-num text-[12px] font-semibold">{f ? `${temp(f.current.temp, unit)}°` : t("weather.short")}</span>
        </>
      )}
    </button>
  );
});

// ------------------------------------------------------------------- clock

export const Clock = memo(function Clock({ onClick }: { onClick: (x: number, y: number) => void }) {
  const t = useT();
  const now = useMinuteClock();
  const time = now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const date = now.toLocaleDateString(undefined, { month: "numeric", day: "numeric", year: "numeric" });
  return (
    <button
      type="button"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onClick(r.left + r.width / 2, r.top + r.height / 2);
      }}
      aria-haspopup="dialog"
      aria-label={t("clock.label", { time, date: now.toLocaleDateString(undefined, { dateStyle: "full" }) })}
      className="dock-item flex w-[76px] shrink-0 flex-col items-center justify-center gap-0 leading-none"
    >
      <span className="dock-num text-[12px] font-semibold leading-[15px]">{time}</span>
      <span className="dock-num text-[10.5px] leading-[13px]" style={{ color: "var(--d-muted)" }}>
        {date}
      </span>
    </button>
  );
});

/** Opens the tray popover. */
export function TrayButton({ open, label, onOpen }: { open: boolean; label: string; onOpen: (x: number, y: number) => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={open}
      data-own-menu
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onOpen(r.left + r.width / 2, r.top + r.height / 2);
      }}
      className="dock-item w-7 shrink-0"
    >
      <ChevronUp size={15} strokeWidth={2.4} aria-hidden style={{ color: "var(--d-muted)", transform: open ? "rotate(180deg)" : "none", transition: "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)" }} />
    </button>
  );
}

export function ShowDesktop({ label }: { label: string }) {
  return (
    <button type="button" aria-label={label} onClick={() => void invoke("dock_show_desktop")} className="group grid h-9 w-3 shrink-0 place-items-center rounded-[6px] outline-none">
      <span className="block h-[18px] w-[3px] rounded-full transition-[height,background-color] group-hover:h-[24px]" style={{ background: "var(--d-divider)" }} />
    </button>
  );
}
