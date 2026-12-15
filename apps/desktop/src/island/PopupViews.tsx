import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { motion } from "motion/react";
import {
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  Bell,
  Bluetooth,
  Camera,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Gamepad2,
  Headphones,
  Inbox,
  Keyboard,
  Mic,
  Mouse,
  Smartphone,
  Speaker,
  Sun,
  Timer,
  Volume1,
  Volume2,
  VolumeX,
  Watch,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { useIcon } from "../dock/useDock";
import { useArtTint } from "../dock/Widgets";
import { friendly } from "../lib/errors";
import { HEAT_COLOR } from "../lib/sensors";
import type { BtDevice, Popup } from "./popups";
import type { Hud } from "./live";

interface Ctx {
  /** Put files on the shelf (and open it). */
  onShelf: (paths: string[]) => void;
  dismiss: () => void;
}

/** One smart popup, laid out for its size. */
export function PopupView({ popup, until, left, paused, ctx }: { popup: Popup; until: number | null; left: number; paused: boolean; ctx: Ctx }) {
  const b = popup.body;
  let content: ReactNode;
  switch (b.kind) {
    case "hud":
      content = <HudRow hud={b.hud} />;
      break;
    case "privacy":
      content = (
        <Compact icon={b.device === "camera" ? <Camera size={15} className="text-[#30d158]" /> : <Mic size={15} className="text-[#ff9f0a]" />}>
          {b.app} is using your {b.device === "camera" ? "camera" : "microphone"}
        </Compact>
      );
      break;
    case "wifi":
      content = (
        <Compact icon={b.ssid ? <Wifi size={15} className="text-[var(--island-accent)]" /> : <WifiOff size={15} className="text-[var(--island-muted)]" />}>
          {b.ssid ? (
            <>
              <span className="text-[var(--island-muted)]">Connected to</span> {b.ssid}
            </>
          ) : (
            "Wi-Fi disconnected"
          )}
        </Compact>
      );
      break;
    case "focus":
      content = <Compact icon={<Timer size={15} className="text-[#ff9a5c]" />}>{b.phase === "work" ? "Focus done. Time for a break" : "Break's over. Back to it"}</Compact>;
      break;
    case "power":
      content = b.low ? <LowBattery percent={b.power.percent ?? 0} /> : <PowerRow plugged={b.power.plugged} percent={b.power.percent} />;
      break;
    case "device":
      content = b.connected ? (
        <Medium visual={<DeviceBadge device={b.device} />} title={b.device.name} sub={b.device.battery !== null ? `Connected · ${b.device.battery}% battery` : "Connected"} />
      ) : (
        <Compact icon={<DeviceIcon kind={b.device.kind} size={15} />}>
          <span className="text-[var(--island-muted)]">Disconnected</span> {b.device.name}
        </Compact>
      );
      break;
    case "toast":
      content = <ToastView app={b.app} title={b.title} body={b.body} count={b.count} dismiss={ctx.dismiss} />;
      break;
    case "download":
      content = <DownloadView name={b.name} path={b.path} ctx={ctx} />;
      break;
    case "screenshot":
      content = <ScreenshotView name={b.name} path={b.path} ctx={ctx} />;
      break;
    case "track":
      content = <TrackView title={b.title} artist={b.artist} artwork={b.artwork} />;
      break;
    case "digest":
      content = (
        <Medium
          visual={
            <span className="grid h-10 w-10 place-items-center rounded-[12px] bg-fg/10">
              <Bell size={18} />
            </span>
          }
          title={`${b.count} ${b.count === 1 ? "thing" : "things"} while you were busy`}
          sub={b.apps.join(", ")}
          actions={<Action label="Show" onClick={() => void invoke("dock_open_notifications").catch(() => undefined)} />}
        />
      );
      break;
  }
  return (
    <div className="relative h-full w-full">
      {content}
      {popup.size !== "compact" && <Countdown key={`${popup.id}-${until ?? "p"}`} until={until} left={left} paused={paused} />}
    </div>
  );
}

/** A hairline along the bottom that runs out with the popup's time (it stops while pointed at). */
function Countdown({ until, left, paused }: { until: number | null; left: number; paused: boolean }) {
  const [start] = useState(() => (until === null ? left : Math.max(0, until - performance.now())));
  return (
    <span aria-hidden className="pointer-events-none absolute inset-x-6 bottom-[3px] h-[2px] overflow-hidden rounded-full bg-fg/10">
      <motion.span
        className="absolute inset-y-0 left-0 rounded-full bg-fg/45"
        initial={{ width: `${Math.min(100, (start / 7000) * 100 + 20)}%` }}
        animate={paused ? undefined : { width: "0%" }}
        transition={{ duration: start / 1000, ease: "linear" }}
      />
    </span>
  );
}

// ---------------------------------------------------------------- layouts

function Compact({ icon, children, trailing }: { icon: ReactNode; children: ReactNode; trailing?: ReactNode }) {
  return (
    <div className="flex h-full w-full items-center gap-2.5 px-4 text-[0.78rem] font-semibold">
      <span className="grid shrink-0 place-items-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing}
    </div>
  );
}

function Medium({ visual, title, sub, actions, badge }: { visual: ReactNode; title: string; sub?: string; actions?: ReactNode; badge?: ReactNode }) {
  return (
    <div className="flex h-full w-full items-center gap-3 pe-3.5 ps-3.5">
      <motion.span className="relative shrink-0" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 520, damping: 26, delay: 0.05 }}>
        {visual}
        {badge}
      </motion.span>
      <motion.span className="min-w-0 flex-1" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.22, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}>
        <span className="block truncate text-[0.84rem] font-bold leading-[1.15rem]" title={title}>
          {title}
        </span>
        {sub && <span className="block truncate text-[0.72rem] leading-[1rem] text-[var(--island-muted)]">{sub}</span>}
      </motion.span>
      {actions && (
        <motion.span className="flex shrink-0 items-center gap-1" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.14 }} data-no-drag>
          {actions}
        </motion.span>
      )}
    </div>
  );
}

function Action({ label, onClick, icon, primary }: { label: string; onClick: () => void; icon?: ReactNode; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title={label}
      aria-label={label}
      className={`flex h-7 items-center gap-1 rounded-full px-2.5 text-[0.7rem] font-bold outline-none transition-[background-color,transform] duration-150 active:scale-95 focus-visible:shadow-[0_0_0_2px_var(--island-accent)] ${
        primary ? "bg-[var(--island-accent)] text-white hover:brightness-110" : "bg-fg/10 hover:bg-fg/[0.18]"
      } ${icon && !primary ? "w-7 justify-center px-0" : ""}`}
    >
      {icon}
      {(!icon || primary) && label}
    </button>
  );
}

// ---------------------------------------------------------------- pieces

function HudRow({ hud }: { hud: Hud }) {
  const muted = hud.kind === "volume" && hud.muted;
  const Icon = hud.kind === "brightness" ? Sun : muted || hud.value === 0 ? VolumeX : hud.value < 0.5 ? Volume1 : Volume2;
  const pct = Math.round(hud.value * 100);
  return (
    <div className="flex h-full w-full items-center gap-2.5 px-4 text-[0.78rem] font-semibold">
      <Icon size={16} className="shrink-0" aria-hidden />
      <span
        role="meter"
        aria-label={hud.kind === "brightness" ? "Brightness" : "Volume"}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={muted ? 0 : pct}
        className="relative h-[6px] flex-1 overflow-hidden rounded-full bg-fg/15"
      >
        <motion.span
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ background: muted ? "color-mix(in srgb, var(--island-text) 35%, transparent)" : "var(--island-text)" }}
          initial={false}
          animate={{ width: `${pct}%` }}
          transition={{ type: "spring", stiffness: 700, damping: 45 }}
        />
      </span>
      <span className="w-9 shrink-0 text-right tabular-nums">{muted ? "Muted" : pct}</span>
    </div>
  );
}

function PowerRow({ plugged, percent }: { plugged: boolean; percent: number | null }) {
  const full = plugged && percent === 100;
  const Icon = plugged ? (full ? BatteryFull : BatteryCharging) : BatteryMedium;
  return (
    <Compact
      icon={<Icon size={17} className={plugged ? "text-[#34c47c]" : "text-[var(--island-muted)]"} />}
      trailing={
        percent !== null && (
          <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
            <span className="relative h-[7px] w-10 overflow-hidden rounded-full bg-fg/15">
              <motion.span
                className="absolute inset-y-0 left-0 rounded-full"
                style={{ background: plugged ? "#34c47c" : "var(--island-text)" }}
                initial={{ width: plugged ? `${Math.max(0, percent - 18)}%` : `${percent}%` }}
                animate={{ width: `${percent}%` }}
                transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
              />
            </span>
            {percent}%
          </span>
        )
      }
    >
      {plugged ? (full ? "Fully charged" : "Charging") : "On battery"}
    </Compact>
  );
}

function LowBattery({ percent }: { percent: number }) {
  return (
    <Medium
      visual={
        <span className="grid h-10 w-10 place-items-center rounded-[12px]" style={{ background: "color-mix(in srgb, #ff5a5f 18%, transparent)", color: "#ff5a5f" }}>
          <BatteryLow size={20} />
        </span>
      }
      title={`Battery low · ${percent}%`}
      sub="Plug in soon, or turn on Energy saver"
      actions={<Action label="Energy saver" onClick={() => void invoke("dock_launch", { target: "ms-settings:batterysaver" }).catch(() => undefined)} />}
    />
  );
}

export function DeviceIcon({ kind, size = 18 }: { kind: BtDevice["kind"]; size?: number }) {
  const Icon = { headphones: Headphones, speaker: Speaker, mouse: Mouse, keyboard: Keyboard, controller: Gamepad2, phone: Smartphone, watch: Watch, other: Bluetooth }[kind] ?? Bluetooth;
  return <Icon size={size} aria-hidden />;
}

/** Device glyph inside a battery ring that fills to its level. */
function DeviceBadge({ device }: { device: BtDevice }) {
  const r = 18;
  const c = 2 * Math.PI * r;
  const level = device.battery;
  const color = level === null ? "var(--island-accent)" : HEAT_COLOR[level <= 15 ? "hot" : level <= 30 ? "warn" : "ok"];
  return (
    <span className="relative grid h-11 w-11 place-items-center">
      <svg viewBox="0 0 44 44" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx={22} cy={22} r={r} fill="none" stroke="color-mix(in srgb, var(--island-text) 14%, transparent)" strokeWidth={3} />
        {level !== null && (
          <motion.circle
            cx={22}
            cy={22}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={3}
            strokeLinecap="round"
            strokeDasharray={c}
            initial={{ strokeDashoffset: c }}
            animate={{ strokeDashoffset: c * (1 - level / 100) }}
            transition={{ duration: 1, ease: [0.22, 1, 0.36, 1], delay: 0.15 }}
          />
        )}
      </svg>
      <DeviceIcon kind={device.kind} size={18} />
    </span>
  );
}

function ToastView({ app, title, body, count, dismiss }: { app: string; title: string; body: string; count: number; dismiss: () => void }) {
  const icon = useIcon(`shell:AppsFolder\\${app}`);
  return (
    <Medium
      visual={
        icon ? (
          <img src={icon} alt="" className="h-10 w-10 rounded-[10px] object-contain" draggable={false} />
        ) : (
          <span className="grid h-10 w-10 place-items-center rounded-[12px] bg-fg/10">
            <Bell size={18} />
          </span>
        )
      }
      badge={
        count > 1 && (
          <motion.span key={count} initial={{ scale: 0.4 }} animate={{ scale: 1 }} className="absolute -right-1.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#ff4d5e] px-1 text-[0.62rem] font-extrabold text-white">
            {count}
          </motion.span>
        )
      }
      title={title}
      sub={count > 1 ? `${count} new · ${body}` : body}
      actions={
        <>
          <Action
            label="Open"
            primary
            onClick={() => {
              void invoke("system_open_app", { aumid: app }).catch(() => undefined);
              dismiss();
            }}
          />
          <Action label="Dismiss" icon={<X size={13} />} onClick={dismiss} />
        </>
      }
    />
  );
}

function DownloadView({ name, path, ctx }: { name: string; path: string; ctx: Ctx }) {
  // Pictures show themselves; other files show their icon.
  const icon = useThumbnail(path, 96);
  const [error, setError] = useState<string | null>(null);
  const run = (cmd: string) => void invoke(cmd, { path }).then(ctx.dismiss).catch((e: unknown) => setError(friendly(e)));
  return (
    <Medium
      visual={
        <span className="relative grid h-10 w-10 place-items-center" onPointerDown={(e) => dragOut(e, [path])} title="Drag it anywhere">
          {icon ? (
            <img src={icon} alt="" className="h-10 w-10 rounded-[8px] object-cover" draggable={false} />
          ) : icon === undefined ? (
            <span className="island-shimmer h-10 w-10 rounded-[8px]" />
          ) : (
            <Download size={20} className="text-[var(--island-accent)]" />
          )}
        </span>
      }
      badge={
        <span className="absolute -bottom-1 -right-1 grid h-4 w-4 place-items-center rounded-full bg-[#34c47c] text-white">
          <Download size={9} strokeWidth={3} />
        </span>
      }
      title={name}
      sub={error ?? "Downloaded · drag it, or keep it on the shelf"}
      actions={
        <>
          <Action label="Open" primary onClick={() => run("shelf_open")} />
          <Action label="Show in folder" icon={<FolderOpen size={13} />} onClick={() => run("shelf_reveal")} />
          <Action
            label="Keep on the shelf"
            icon={<Inbox size={13} />}
            onClick={() => {
              ctx.onShelf([path]);
              ctx.dismiss();
            }}
          />
        </>
      }
    />
  );
}

function ScreenshotView({ name, path, ctx }: { name: string; path: string; ctx: Ctx }) {
  const thumb = useThumbnail(path, 256);
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="flex h-full w-full items-center gap-3.5 px-3.5 pb-1">
      <motion.button
        type="button"
        onPointerDown={(e) => dragOut(e, [path])}
        onDoubleClick={() => void invoke("shelf_open", { path }).catch(() => undefined)}
        title="Drag it into a chat or folder · double-click to open"
        aria-label={`Screenshot ${name}. Drag it out, or double-click to open.`}
        initial={{ scale: 0.7, rotate: -4, opacity: 0 }}
        animate={{ scale: 1, rotate: 0, opacity: 1 }}
        transition={{ type: "spring", stiffness: 380, damping: 22 }}
        className="relative h-[86px] w-[132px] shrink-0 cursor-grab overflow-hidden rounded-[12px] bg-fg/10 shadow-[0_8px_20px_-8px_rgb(0_0_0/0.6)] outline-none ring-1 ring-fg/15 active:cursor-grabbing"
        data-no-drag
      >
        {thumb ? <img src={thumb} alt="" className="h-full w-full object-cover" draggable={false} /> : <span className="island-shimmer absolute inset-0" />}
        {/* A camera flash as it lands. */}
        <motion.span className="pointer-events-none absolute inset-0 bg-white" initial={{ opacity: 0.85 }} animate={{ opacity: 0 }} transition={{ duration: 0.5, ease: "easeOut" }} />
      </motion.button>
      <div className="min-w-0 flex-1">
        <p className="text-[0.86rem] font-bold">Screenshot saved</p>
        <p className="truncate text-[0.72rem] text-[var(--island-muted)]">{note ?? name}</p>
        <div className="mt-2 flex items-center gap-1" data-no-drag>
          <Action
            label="Copy"
            primary
            icon={<Copy size={12} />}
            onClick={() =>
              void invoke("system_copy_files", { paths: [path] })
                .then(() => setNote("Copied. Paste it anywhere"))
                .catch((e: unknown) => setNote(friendly(e)))
            }
          />
          <Action label="Open" icon={<ExternalLink size={13} />} onClick={() => void invoke("shelf_open", { path }).then(ctx.dismiss).catch(() => undefined)} />
          <Action
            label="Keep on the shelf"
            icon={<Inbox size={13} />}
            onClick={() => {
              ctx.onShelf([path]);
              ctx.dismiss();
            }}
          />
          <Action label="Dismiss" icon={<X size={13} />} onClick={ctx.dismiss} />
        </div>
      </div>
    </div>
  );
}

function TrackView({ title, artist, artwork }: { title: string; artist: string; artwork: string | null }) {
  const tint = useArtTint(artwork);
  const glow = tint ? `rgb(${tint.map(Math.round).join(" ")})` : "var(--island-accent)";
  return (
    <Medium
      visual={
        artwork ? (
          <motion.img
            src={artwork}
            alt=""
            className="h-11 w-11 rounded-[10px] object-cover"
            style={{ boxShadow: `0 0 0 1px rgb(255 255 255 / 0.08), 0 6px 22px -4px ${glow}` }}
            initial={{ rotate: -8 }}
            animate={{ rotate: 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 16 }}
            draggable={false}
          />
        ) : (
          <span className="grid h-11 w-11 place-items-center rounded-[10px] bg-fg/10">
            <Volume2 size={18} />
          </span>
        )
      }
      title={title}
      sub={artist ? `Now playing · ${artist}` : "Now playing"}
    />
  );
}

// ---------------------------------------------------------------- helpers

/** Drag files out of the island into any app (after a small move). */
export function dragOut(e: ReactPointerEvent, paths: string[]) {
  if (e.button !== 0) return;
  const start = { x: e.clientX, y: e.clientY };
  const el = e.currentTarget as HTMLElement;
  const move = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return;
    stop();
    void invoke("shelf_drag_out", { paths }).catch(() => undefined);
  };
  const stop = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", stop);
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", stop);
}

const thumbCache = new Map<string, string | null>();

/** A file's picture (cached); undefined while loading. */
export function useThumbnail(path: string, size: number): string | null | undefined {
  const key = `${size}:${path}`;
  const [thumb, setThumb] = useState<string | null | undefined>(() => thumbCache.get(key));
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    if (thumbCache.has(key)) return;
    void invoke<string | null>("shelf_thumbnail", { path, size })
      .catch(() => null)
      .then((v) => {
        thumbCache.set(key, v);
        if (alive.current) setThumb(v);
      });
    return () => {
      alive.current = false;
    };
  }, [key, path, size]);
  return thumbCache.get(key) ?? thumb;
}
