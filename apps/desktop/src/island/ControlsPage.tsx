import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, Coffee, Plane, Gamepad2, Loader2, Mic, MicOff, Moon, Scissors, SlidersHorizontal, Sun, SunMoon } from "lucide-react";
import "../dock/dock.css";
import { islandUiVars, PillSlider, useLatest } from "../components/controls";
import { NetworkSection } from "../dock/panels/NetworkSection";
import { OutputIcon, splitDeviceName, useOutputs, volumeIcon } from "../dock/panels/VolumePanel";
import { useDockStats } from "../dock/useDock";
import { useMixer } from "./MixerPage";
import { isTauri } from "../lib/agents";
import { friendly } from "../lib/errors";
import { useT } from "../lib/i18n";
import type { useSettings } from "../lib/settings";
import { DeviceIcon } from "./PopupViews";
import type { BtDevice } from "./popups";

type Settings = ReturnType<typeof useSettings>[0];
type SetSetting = ReturnType<typeof useSettings>[1];

/** The dock's panel classes, re-coloured for the island. */
const VARS = {
  ...islandUiVars,
  "--d-text": "var(--island-text)",
  "--d-popover-text": "var(--island-text)",
  "--d-muted": "var(--island-muted)",
  "--d-hover": "color-mix(in srgb, var(--island-text) 12%, transparent)",
  "--d-well": "color-mix(in srgb, var(--island-text) 8%, transparent)",
  "--d-accent": "var(--island-accent)",
  "--d-on-accent": "#fff",
  "--d-divider": "color-mix(in srgb, var(--island-text) 12%, transparent)",
} as CSSProperties;

interface SystemState {
  keepAwake: boolean;
  dark: boolean | null;
  airplane: boolean | null;
}

/**
 * Quick Controls, Control Center style: Wi-Fi and Bluetooth, everyday
 * switches, brightness and sound with the output picker, connected devices.
 */
export function ControlsPage({ settings, set, gameActive, onMixer }: { settings: Settings; set: SetSetting; gameActive: boolean; onMixer: () => void }) {
  const t = useT();
  const stats = useDockStats();
  const { state: mixer, change } = useMixer();
  const [sys, setSys] = useState<SystemState | null>(null);
  const [brightness, setBrightness] = useState<number | null | undefined>(undefined);
  const [devices, setDevices] = useState<BtDevice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showOutputs, setShowOutputs] = useState(false);
  const { outputs, switching, choose } = useOutputs(showOutputs);

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    void invoke<SystemState>("system_state").then((s) => alive && setSys(s)).catch(() => undefined);
    void invoke<number | null>("dock_brightness").then((b) => alive && setBrightness(b)).catch(() => alive && setBrightness(null));
    const loadDevices = () => void invoke<BtDevice[]>("island_devices").then((d) => alive && setDevices(d)).catch(() => undefined);
    loadDevices();
    const id = window.setInterval(loadDevices, 8000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  const sendBrightness = useLatest((v) => invoke<number>("dock_brightness_set", { value: v }).then(setBrightness));
  const sendVolume = useLatest((v) => invoke("dock_volume", { set: v / 100 }));
  const [liveVol, setLiveVol] = useState<number | null>(null);
  const vol = liveVol ?? stats?.volume ?? Math.round((mixer?.master ?? 0) * 100);
  const muted = stats?.muted ?? mixer?.muted ?? false;

  const run = useCallback(<T,>(p: Promise<T>, then: (v: T) => void) => {
    setError(null);
    p.then(then).catch((e: unknown) => setError(friendly(e)));
  }, []);

  const dnd = settings["dock.dnd"] === "1";
  const game = settings["island.game"];

  return (
    <div data-scroll data-no-drag className="island-scroll -mx-2 h-full overflow-y-auto overscroll-contain px-2 pb-2" style={VARS}>
      <NetworkSection t={t} />

      <div className="mt-2 grid grid-cols-7 gap-1" role="group" aria-label="Quick switches">
        <Round label="Do not disturb" on={dnd} onClick={() => set("dock.dnd", dnd ? "0" : "1")} icon={<Moon size={16} />} />
        <Round
          label="Keep awake"
          on={!!sys?.keepAwake}
          disabled={!sys}
          onClick={() => run(invoke<SystemState>("system_keep_awake", { on: !sys?.keepAwake }), setSys)}
          icon={<Coffee size={16} />}
        />
        <Round
          label={sys?.dark ? "Dark mode" : "Light mode"}
          on={!!sys?.dark}
          disabled={!sys || sys.dark === null}
          onClick={() => run(invoke<SystemState>("system_set_dark", { dark: !sys?.dark }), setSys)}
          icon={<SunMoon size={16} />}
        />
        <Round
          label={mixer?.micMuted ? "Mic off" : "Mic on"}
          on={mixer?.micMuted === false}
          disabled={mixer?.micMuted === null || mixer === null}
          onClick={() => change({ target: "mic", muted: !mixer?.micMuted }, true)}
          icon={mixer?.micMuted ? <MicOff size={16} /> : <Mic size={16} />}
        />
        <Round
          label="Airplane"
          on={!!sys?.airplane}
          disabled={!sys || sys.airplane === null}
          onClick={() => run(invoke<SystemState>("system_set_airplane", { on: !sys?.airplane }), setSys)}
          icon={<Plane size={16} />}
        />
        <Round label="Screenshot" on={false} onClick={() => void invoke("dock_launch", { target: "ms-screenclip:" }).catch(() => undefined)} icon={<Scissors size={16} />} />
        <Round
          label={game === "on" ? "Game mode" : game === "off" ? "Game off" : "Game auto"}
          on={gameActive}
          badge={game === "auto" ? "A" : undefined}
          onClick={() => set("island.game", game === "auto" ? "on" : game === "on" ? "off" : "auto")}
          icon={<Gamepad2 size={16} />}
        />
      </div>

      <div className="mt-2.5 flex flex-col gap-2">
        {typeof brightness === "number" && (
          <Level label="Display" icon={<Sun size={15} />} value={brightness} onChange={(v) => sendBrightness(v)} valueText={`${brightness}%`} />
        )}
        <div>
          <div className="flex items-center justify-between pb-1">
            <p className="text-[0.72rem] font-semibold text-[var(--island-muted)]">Sound</p>
            <span className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowOutputs((s) => !s)}
                aria-expanded={showOutputs}
                className="flex max-w-[220px] items-center gap-1 rounded-full px-2 py-0.5 text-[0.7rem] font-semibold text-[var(--island-muted)] outline-none transition-colors hover:bg-fg/10 hover:text-fg focus-visible:shadow-[0_0_0_2px_var(--island-accent)]"
              >
                <span className="truncate">{splitDeviceName(mixer?.device ?? "")[0] || "Output"}</span>
                <ChevronDown size={12} style={{ transform: showOutputs ? "rotate(180deg)" : "none", transition: "transform 200ms" }} />
              </button>
              <button
                type="button"
                onClick={onMixer}
                title="Volume of each app"
                aria-label="Volume of each app"
                className="grid h-6 w-6 place-items-center rounded-full text-[var(--island-muted)] outline-none transition-colors hover:bg-fg/10 hover:text-fg"
              >
                <SlidersHorizontal size={12} />
              </button>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void invoke("dock_volume", { toggleMute: true }).catch(() => undefined)}
              aria-label={muted ? "Unmute" : "Mute"}
              aria-pressed={muted}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full outline-none transition-[background-color,transform] active:scale-90"
              style={muted ? { background: "#ff5a5f", color: "#fff" } : { background: "var(--ui-hover)" }}
            >
              {volumeIcon(vol, muted, 15)}
            </button>
            <div className="min-w-0 flex-1">
              <PillSlider
                label="Volume"
                value={stats === null && mixer === null ? null : vol}
                off={muted}
                height={30}
                onChange={(v) => {
                  setLiveVol(v);
                  sendVolume(v);
                }}
                onCommit={() => window.setTimeout(() => setLiveVol(null), 400)}
              />
            </div>
            <span className="w-9 shrink-0 text-right text-[0.74rem] font-semibold tabular-nums">{muted ? "Off" : vol}</span>
          </div>
          <AnimatePresence initial={false}>
            {showOutputs && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                <div role="radiogroup" aria-label="Sound output" className="mt-1.5 flex flex-col gap-0.5 rounded-[14px] bg-fg/[0.06] p-1">
                  {outputs === null ? (
                    <span className="island-shimmer m-1 block h-6 rounded-[8px]" />
                  ) : (
                    outputs.map((o) => {
                      const [main, sub] = splitDeviceName(o.name);
                      return (
                        <button key={o.id} type="button" role="radio" aria-checked={o.default} onClick={() => void choose(o)} className="dock-row h-[34px]! gap-2">
                          <OutputIcon kind={o.kind} size={14} />
                          <span className="min-w-0 flex-1 truncate text-start text-[0.76rem]">
                            {main}
                            {sub && <span className="text-[var(--island-muted)]"> · {sub}</span>}
                          </span>
                          {switching === o.id ? <Loader2 size={13} className="animate-spin" /> : o.default ? <Check size={13} strokeWidth={2.6} /> : null}
                        </button>
                      );
                    })
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {devices.length > 0 && (
        <div className="mt-2.5">
          <p className="pb-1 text-[0.72rem] font-semibold text-[var(--island-muted)]">Connected</p>
          <div className="flex flex-wrap gap-1.5">
            {devices.map((d) => (
              <span key={d.id} className="flex items-center gap-1.5 rounded-full bg-fg/[0.08] py-1 pe-2.5 ps-2 text-[0.72rem] font-semibold">
                <DeviceIcon kind={d.kind} size={13} />
                <span className="max-w-[140px] truncate">{d.name}</span>
                {d.battery !== null && <span className="tabular-nums text-[var(--island-muted)]">{d.battery}%</span>}
              </span>
            ))}
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-[0.74rem] text-[#ff6b7a]">
          {error}
        </p>
      )}
    </div>
  );
}

function Round({ label, on, onClick, icon, disabled, badge }: { label: string; on: boolean; onClick: () => void; icon: ReactNode; disabled?: boolean; badge?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="group flex min-w-0 flex-col items-center gap-1 outline-none disabled:opacity-40"
    >
      <motion.span
        className="relative grid h-10 w-10 place-items-center rounded-full transition-colors duration-200 group-focus-visible:shadow-[0_0_0_2px_var(--island-accent)]"
        style={on ? { background: "var(--island-accent)", color: "#fff" } : { background: "color-mix(in srgb, var(--island-text) 10%, transparent)" }}
        whileTap={{ scale: 0.88 }}
        transition={{ type: "spring", stiffness: 600, damping: 26 }}
      >
        {icon}
        {badge && <span className="absolute -right-0.5 -top-0.5 grid h-3.5 w-3.5 place-items-center rounded-full bg-[var(--island-solid)] text-[0.5rem] font-extrabold ring-1 ring-fg/20">{badge}</span>}
      </motion.span>
      <span className="w-full truncate text-center text-[0.6rem] font-semibold text-[var(--island-muted)]">{label}</span>
    </button>
  );
}

function Level({ label, icon, value, onChange, valueText }: { label: string; icon: ReactNode; value: number; onChange: (v: number) => void; valueText: string }) {
  const [live, setLive] = useState<number | null>(null);
  return (
    <div>
      <p className="pb-1 text-[0.72rem] font-semibold text-[var(--island-muted)]">{label}</p>
      <div className="flex items-center gap-2">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full" style={{ background: "var(--ui-hover)" }} aria-hidden>
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <PillSlider
            label={label}
            value={live ?? value}
            height={30}
            valueText={valueText}
            onChange={(v) => {
              setLive(v);
              onChange(v);
            }}
            onCommit={() => window.setTimeout(() => setLive(null), 500)}
          />
        </div>
        <span className="w-9 shrink-0 text-right text-[0.74rem] font-semibold tabular-nums">{live ?? value}</span>
      </div>
    </div>
  );
}
