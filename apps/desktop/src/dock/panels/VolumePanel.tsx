import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AnimatePresence, motion } from "motion/react";
import { Check, Headphones, Loader2, Monitor, Settings2, Speaker, Volume, Volume1, Volume2, VolumeX } from "lucide-react";
import { PillSlider, useLatest } from "../../components/controls";
import { useMixer, type AppVolume } from "../../island/MixerPage";
import { friendly } from "../../lib/errors";
import { isTauri } from "../../lib/agents";
import { openSettings } from "../../lib/net";
import type { StringKey } from "../../lib/i18n";
import { useDockStats, useIcon } from "../useDock";

type T = (k: StringKey, v?: Record<string, string | number>) => string;

export interface Output {
  id: string;
  name: string;
  kind: "headphones" | "speakers" | "hdmi" | "other";
  default: boolean;
}

/** Sound outputs, and switching the default one. */
export function useOutputs(active = true) {
  const [outputs, setOutputs] = useState<Output[] | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!isTauri() || !active) return;
    let alive = true;
    const load = () =>
      void invoke<Output[]>("audio_outputs")
        .then((o) => alive && setOutputs(o))
        .catch(() => alive && setOutputs([]));
    load();
    const id = window.setInterval(load, 5000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [active]);
  const choose = useCallback(async (o: Output) => {
    if (o.default) return;
    setSwitching(o.id);
    setError(null);
    // Optimistic tick on the chosen device.
    setOutputs((cur) => cur?.map((x) => ({ ...x, default: x.id === o.id })) ?? cur);
    try {
      setOutputs(await invoke<Output[]>("audio_output_set", { id: o.id }));
    } catch (e) {
      setError(friendly(e));
      void invoke<Output[]>("audio_outputs").then(setOutputs).catch(() => undefined);
    } finally {
      setSwitching(null);
    }
  }, []);
  return { outputs, switching, error, choose };
}

/** Short, friendly device name: "Speakers (Realtek(R) Audio)" → "Speakers" + "Realtek Audio". */
export function splitDeviceName(name: string): [string, string] {
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(name);
  if (!m) return [name, ""];
  return [m[1]!.trim() || name, m[2]!.replace(/\(R\)|\(TM\)/gi, "").replace(/\s+/g, " ").trim()];
}

export function OutputIcon({ kind, size = 15 }: { kind: Output["kind"]; size?: number }) {
  if (kind === "headphones") return <Headphones size={size} aria-hidden />;
  if (kind === "hdmi") return <Monitor size={size} aria-hidden />;
  return <Speaker size={size} aria-hidden />;
}

export function volumeIcon(v: number, muted: boolean, size = 16) {
  const Icon = muted || v === 0 ? VolumeX : v < 34 ? Volume : v < 67 ? Volume1 : Volume2;
  return <Icon size={size} aria-hidden />;
}

/** The dock's volume popover: big slider, output picker, loudest apps. */
export function VolumePanel({ t }: { t: T }) {
  const stats = useDockStats();
  const { state: mixer, change } = useMixer();
  const { outputs, switching, error, choose } = useOutputs();
  const send = useLatest((v) => invoke("dock_volume", { set: v / 100 }));
  const [live, setLive] = useState<number | null>(null);
  const vol = live ?? stats?.volume ?? Math.round((mixer?.master ?? 0) * 100);
  const muted = stats?.muted ?? mixer?.muted ?? false;
  const apps = (mixer?.apps ?? []).slice(0, 4);

  return (
    <div className="flex flex-col gap-2.5 p-1.5">
      <div className="flex items-center gap-2.5 px-0.5">
        <button
          type="button"
          onClick={() => void invoke("dock_volume", { toggleMute: true }).catch(() => undefined)}
          aria-label={muted ? t("stats.unmute") : t("launcher.mute")}
          aria-pressed={muted}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full outline-none transition-[background-color,color,transform] duration-200 active:scale-90 focus-visible:shadow-[0_0_0_2px_var(--ui-accent)]"
          style={muted ? { background: "#e5484d", color: "#fff" } : { background: "var(--ui-accent)", color: "var(--ui-on-accent)" }}
        >
          {volumeIcon(vol, muted, 17)}
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold leading-4">{t("launcher.sound")}</p>
          <p className="truncate text-[11px] leading-[14px]" style={{ color: "var(--ui-muted)" }}>
            {splitDeviceName(outputs?.find((o) => o.default)?.name ?? mixer?.device ?? "")[0] || "—"}
          </p>
        </div>
        <motion.span key={muted ? "m" : "v"} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="dock-num text-[22px] font-semibold tracking-tight">
          {stats === null && mixer === null ? "—" : muted ? t("stats.off") : `${vol}`}
          {!muted && stats !== null && <span className="text-[12px] font-medium" style={{ color: "var(--ui-muted)" }}>%</span>}
        </motion.span>
      </div>

      <PillSlider
        label={t("launcher.sound")}
        value={stats === null && mixer === null ? null : vol}
        off={muted}
        height={34}
        icon={volumeIcon(vol, muted, 15)}
        onChange={(v) => {
          setLive(v);
          send(v);
        }}
        onCommit={() => window.setTimeout(() => setLive(null), 400)}
      />

      {outputs && outputs.length > 1 && (
        <section aria-label={t("volume.output")}>
          <p className="px-1 pb-1 text-[11px] font-semibold" style={{ color: "var(--ui-muted)" }}>
            {t("volume.output")}
          </p>
          <div role="radiogroup" aria-label={t("volume.output")} className="flex flex-col gap-0.5">
            {outputs.map((o) => {
              const [main, sub] = splitDeviceName(o.name);
              return (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={o.default}
                  onClick={() => void choose(o)}
                  className="dock-row h-[38px]! gap-2.5"
                >
                  <span
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-full transition-colors duration-200"
                    style={o.default ? { background: "var(--ui-accent)", color: "var(--ui-on-accent)" } : { background: "var(--ui-well)" }}
                  >
                    <OutputIcon kind={o.kind} size={14} />
                  </span>
                  <span className="min-w-0 flex-1 text-start">
                    <span className="block truncate text-[12.5px] font-medium leading-4">{main}</span>
                    {sub && (
                      <span className="block truncate text-[10.5px] leading-[13px]" style={{ color: "var(--ui-muted)" }}>
                        {sub}
                      </span>
                    )}
                  </span>
                  {switching === o.id ? <Loader2 size={14} className="animate-spin" aria-hidden /> : o.default ? <Check size={14} strokeWidth={2.6} aria-hidden /> : null}
                </button>
              );
            })}
          </div>
          {error && (
            <p role="alert" className="px-1 pt-1 text-[11.5px]" style={{ color: "#e5484d" }}>
              {error}
            </p>
          )}
        </section>
      )}

      <AnimatePresence initial={false}>
        {apps.length > 0 && (
          <motion.section initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} aria-label={t("volume.apps")}>
            <p className="px-1 pb-1.5 text-[11px] font-semibold" style={{ color: "var(--ui-muted)" }}>
              {t("volume.apps")}
            </p>
            <div className="flex flex-col gap-2">
              {apps.map((a) => (
                <AppRow key={a.exe} app={a} t={t} onChange={(v) => change({ target: "app", pids: a.pids, volume: v / 100 })} onMute={() => change({ target: "app", pids: a.pids, muted: !a.muted }, true)} />
              ))}
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      <div className="h-px" style={{ background: "var(--ui-divider)" }} />
      <button type="button" className="dock-menu-item" role="menuitem" onClick={() => openSettings("ms-settings:sound")}>
        <Settings2 size={13} aria-hidden />
        <span className="flex-1">{t("volume.settings")}</span>
      </button>
    </div>
  );
}

function AppRow({ app, t, onChange, onMute }: { app: AppVolume; t: T; onChange: (v: number) => void; onMute: () => void }) {
  const icon = useIcon(app.exe);
  return (
    <div className="flex items-center gap-2 px-0.5">
      <button
        type="button"
        onClick={onMute}
        aria-label={app.muted ? t("volume.unmuteApp", { name: app.name }) : t("volume.muteApp", { name: app.name })}
        title={app.name}
        className="relative grid h-7 w-7 shrink-0 place-items-center rounded-[8px] outline-none transition-[opacity,transform] active:scale-90 focus-visible:shadow-[0_0_0_2px_var(--ui-accent)]"
        style={{ opacity: app.muted ? 0.45 : 1 }}
      >
        {icon ? <img src={icon} alt="" className="h-5 w-5" draggable={false} /> : <span className="text-[11px] font-bold">{app.name.slice(0, 1)}</span>}
        {app.muted && <VolumeX size={10} strokeWidth={3} className="absolute -bottom-0.5 -right-0.5 rounded-full bg-[#e5484d] p-[1px] text-white" aria-hidden />}
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate pb-0.5 text-[11px] font-medium leading-[13px]">{app.name}</p>
        <PillSlider label={t("volume.appLevel", { name: app.name })} value={Math.round(app.volume * 100)} off={app.muted} height={14} onChange={onChange} />
      </div>
      <span className="dock-num w-7 shrink-0 text-end text-[11px]" style={{ color: "var(--ui-muted)" }}>
        {Math.round(app.volume * 100)}
      </span>
    </div>
  );
}
