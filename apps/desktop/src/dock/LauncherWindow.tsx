import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Bluetooth, Camera, Lock, LogOut, Moon, Music2, Pin, PinOff, Power, RotateCw, Search, Settings, Sparkles, Sun, Volume1, Volume2, VolumeX, Wifi } from "lucide-react";
import { CloudyPet, PetEngine } from "@cloudy/pet-rig";
import "./dock.css";
import { useSettings } from "../lib/settings";
import { isTauri } from "../lib/agents";
import { useT, type StringKey } from "../lib/i18n";
import { dockTheme, themeVars } from "./themes";
import { glassMenuTheme, useAcrylic, useSystemDark } from "./glass";
import { useDockApps, useDockStats, useIcon, type DockApp } from "./useDock";
import { rank } from "./search";

interface IndexedApp {
  name: string;
  target: string;
}

const AVATAR = new PetEngine().tick(0);

interface Radios {
  wifi: boolean | null;
  bluetooth: boolean | null;
}

type PowerAction = "lock" | "sleep" | "signout" | "restart" | "shutdown";
/** These end the session: ask for a second click first. */
const CONFIRM: Partial<Record<PowerAction, StringKey>> = {
  signout: "power.confirmSignout",
  restart: "power.confirmRestart",
  shutdown: "power.confirmShutdown",
};

/**
 * Cloudy's start menu. Type to search every installed app; otherwise shows
 * your pinned apps and quick settings. Esc or clicking away closes it.
 */
export function LauncherWindow() {
  const [settings, set] = useSettings();
  const dark = useSystemDark();
  const base = dockTheme(settings["dock.theme"]);
  const theme = glassMenuTheme(base, dark);
  const acrylic = useAcrylic(base, dark);
  const stats = useDockStats();
  const [brightness, setBrightness] = useState<number | null | undefined>(undefined);
  const apps = useDockApps();
  const [index, setIndex] = useState<IndexedApp[] | null>(null);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const [user, setUser] = useState("");
  const t = useT();
  const [radios, setRadios] = useState<Radios | null>(null);
  const [radioBusy, setRadioBusy] = useState<string | null>(null);
  const [powerOpen, setPowerOpen] = useState(false);
  const [confirming, setConfirming] = useState<PowerAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadIndex = useCallback(() => {
    if (!isTauri()) return;
    void invoke<IndexedApp[]>("dock_app_index").then(setIndex).catch(() => setIndex([]));
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    const first = window.setTimeout(loadIndex, 0);
    void invoke<string>("dock_user_name").then(setUser).catch(() => undefined);
    const loadRadios = () => void invoke<Radios>("dock_radios").then(setRadios).catch(() => setRadios({ wifi: null, bluetooth: null }));
    loadRadios();
    // null: this screen's brightness can't be changed (the slider stays hidden).
    const loadBrightness = () => void invoke<number | null>("dock_brightness").then(setBrightness).catch(() => setBrightness(null));
    loadBrightness();
    const un = listen("launcher://open", () => {
      setQuery("");
      setSel(0);
      setPowerOpen(false);
      setConfirming(null);
      setNotice(null);
      loadRadios();
      loadBrightness();
      setOpenKey((k) => k + 1);
      loadIndex();
      // The window gains focus a moment after it shows; keep trying briefly.
      for (const ms of [20, 90, 200, 400]) window.setTimeout(() => inputRef.current?.focus(), ms);
    });
    const unFocus = getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (!focused) void invoke("launcher_hide");
      else inputRef.current?.focus();
    });
    return () => {
      window.clearTimeout(first);
      void un.then((f) => f());
      void unFocus.then((f) => f());
    };
  }, [loadIndex]);

  const results = useMemo(() => (query.trim() && index ? rank(index, query, 8) : []), [index, query]);
  // Which results are already on the dock (by launch target, or by name for taskbar-copied shortcuts).
  const [pinnedKeys, setPinnedKeys] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!isTauri()) return;
    void invoke<string[]>("dock_pinned_targets").then((k) => setPinnedKeys(new Set(k))).catch(() => undefined);
  }, [apps]);
  const isPinned = (a: IndexedApp) => pinnedKeys.has(a.target) || pinnedKeys.has(a.name.toLowerCase());
  const togglePin = (a: IndexedApp) => {
    const on = !isPinned(a);
    // Optimistic tick; the dock's app list event re-syncs it.
    setPinnedKeys((k) => {
      const n = new Set(k);
      for (const key of [a.target, a.name.toLowerCase()]) {
        if (on) n.add(key);
        else n.delete(key);
      }
      return n;
    });
    void invoke("dock_pin_toggle", { target: a.target }).catch(() =>
      invoke<string[]>("dock_pinned_targets").then((k) => setPinnedKeys(new Set(k))).catch(() => undefined),
    );
  };
  const pinned = useMemo(() => (apps ?? []).filter((a) => a.pinned).slice(0, 15), [apps]);

  const setRadio = (kind: "wifi" | "bluetooth", on: boolean) => {
    setRadioBusy(kind);
    setNotice(null);
    // Optimistic: flip now, settle with what Windows reports.
    setRadios((r) => (r ? { ...r, [kind]: on } : r));
    invoke<Radios>("dock_radio_set", { kind, on })
      .then(setRadios)
      .catch((e: unknown) => {
        setNotice(String(e));
        void invoke<Radios>("dock_radios").then(setRadios).catch(() => undefined);
      })
      .finally(() => setRadioBusy(null));
  };

  const power = (action: PowerAction) => {
    if (CONFIRM[action] && confirming !== action) {
      setConfirming(action);
      return;
    }
    setConfirming(null);
    setPowerOpen(false);
    void invoke("launcher_hide");
    invoke("dock_power", { action }).catch((e: unknown) => setNotice(String(e)));
  };

  const launch = (target: string) => {
    void invoke("dock_launch", { target }).catch(() => undefined);
  };
  const close = () => void invoke("launcher_hide");

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (query) setQuery("");
      else close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((s) => Math.min(s + 1, Math.max(0, results.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel((s) => Math.max(0, s - 1));
    } else if (e.key === "Enter") {
      const r = results[sel];
      if (r) launch(r.target);
    }
  };

  return (
    <div className={`dock-root h-full w-full ${acrylic ? "" : "p-2"}`} style={themeVars(theme) as CSSProperties} data-theme={theme.id} data-acrylic={acrylic}>
      <motion.div
        key={openKey}
        className={`${acrylic ? "dock-sheet" : "dock-popover"} relative flex h-full flex-col overflow-hidden`}
        style={{ position: "relative", borderRadius: acrylic ? 0 : 18 }}
        initial={{ opacity: 0, y: 14, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 460, damping: 34 }}
      >
        <div className="p-3 pb-2">
          <label className="flex h-11 items-center gap-2.5 rounded-[14px] px-3.5 transition-shadow focus-within:shadow-[0_0_0_2px_var(--d-accent)]" style={{ background: "var(--d-well)" }}>
            <Search size={16} strokeWidth={2.2} aria-hidden style={{ opacity: 0.65 }} />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSel(0);
              }}
              onKeyDown={onKey}
              placeholder={t("launcher.search")}
              aria-label={t("launcher.search")}
              spellCheck={false}
              autoComplete="off"
              autoFocus
              className="h-full min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:opacity-60"
              style={{ color: "inherit", outline: "none" }}
            />
          </label>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3">
          <AnimatePresence mode="popLayout" initial={false}>
            {query.trim() ? (
              <motion.ul key="results" role="listbox" aria-label={t("launcher.apps")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
                {index === null &&
                  Array.from({ length: 5 }, (_, i) => (
                    <li key={i} className="flex h-11 items-center gap-3 px-2">
                      <span className="dock-skeleton h-7 w-7" />
                      <span className="dock-skeleton h-3 w-40" />
                    </li>
                  ))}
                {index !== null && results.length === 0 && (
                  <li className="px-2 py-6 text-center text-[13px]" style={{ opacity: 0.65 }}>
                    {t("launcher.none", { q: query.trim() })}
                  </li>
                )}
                {results.map((r, i) => (
                  <ResultRow
                    key={r.target}
                    app={r}
                    selected={i === sel}
                    pinned={isPinned(r)}
                    pinLabel={t(isPinned(r) ? "app.unpin" : "app.pin")}
                    onHover={() => setSel(i)}
                    onOpen={() => launch(r.target)}
                    onPin={() => togglePin(r)}
                  />
                ))}
              </motion.ul>
            ) : (
              <motion.div key="home" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
                <h2 className="px-1 pb-2 text-[12px] font-semibold" style={{ opacity: 0.6 }}>
                  {t("launcher.pinned")}
                </h2>
                {apps === null ? (
                  <div className="grid grid-cols-5 gap-1">
                    {Array.from({ length: 10 }, (_, i) => (
                      <div key={i} className="flex h-[72px] flex-col items-center justify-center gap-2">
                        <span className="dock-skeleton h-8 w-8" />
                        <span className="dock-skeleton h-2.5 w-10" />
                      </div>
                    ))}
                  </div>
                ) : pinned.length === 0 ? (
                  <p className="px-1 pb-4 text-[12.5px] leading-snug" style={{ opacity: 0.65 }}>
                    {t("launcher.noPins")}
                  </p>
                ) : (
                  <div className="grid grid-cols-5 gap-1">
                    {pinned.map((a) => (
                      <PinnedTile key={a.id} app={a} />
                    ))}
                  </div>
                )}

                <h2 className="px-1 pb-2 pt-4 text-[12px] font-semibold" style={{ opacity: 0.6 }}>
                  {t("launcher.quick")}
                </h2>
                {typeof brightness === "number" && <BrightnessSlider t={t} value={brightness} onChange={setBrightness} />}
                <SoundSlider t={t} volume={stats?.volume ?? null} muted={!!stats?.muted} />
                <div className="grid grid-cols-2 gap-1.5 pb-3">
                  <Toggle
                    label={t("quick.wifi")}
                    icon={<Wifi size={15} />}
                    on={!!radios?.wifi}
                    busy={radioBusy === "wifi" || radios === null}
                    disabled={radios !== null && radios.wifi === null}
                    note={radios !== null && radios.wifi === null ? t("quick.unavailable") : undefined}
                    onChange={(on) => setRadio("wifi", on)}
                  />
                  <Toggle
                    label={t("quick.bluetooth")}
                    icon={<Bluetooth size={15} />}
                    on={!!radios?.bluetooth}
                    busy={radioBusy === "bluetooth" || radios === null}
                    disabled={radios !== null && radios.bluetooth === null}
                    note={radios !== null && radios.bluetooth === null ? t("quick.unavailable") : undefined}
                    onChange={(on) => setRadio("bluetooth", on)}
                  />
                  <Toggle label={t("quick.ambience")} icon={<Music2 size={15} />} on={settings["dock.ambience"] !== "0"} onChange={(on) => set("dock.ambience", on ? "1" : "0")} />
                  <Toggle label={t("quick.dnd")} icon={<Moon size={15} />} on={settings["dock.dnd"] === "1"} onChange={(on) => set("dock.dnd", on ? "1" : "0")} />
                  <Toggle label={t("quick.bulge")} icon={<Sparkles size={15} />} on={settings["dock.bulge"] !== "0"} onChange={(on) => set("dock.bulge", on ? "1" : "0")} />
                  <Toggle label={t("quick.capture")} icon={<Camera size={15} />} on={settings["dock.capture"] !== "0"} onChange={(on) => set("dock.capture", on ? "1" : "0")} />
                  <ActionTile label={t("quick.settings")} icon={<Settings size={15} />} onClick={() => launch("ms-settings:")} />
                </div>
                {notice && (
                  <p role="status" className="px-1 pb-3 text-[12px] leading-snug" style={{ color: "#e5484d" }}>
                    {notice}
                  </p>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="flex h-14 items-center gap-2.5 px-4" style={{ borderTop: "1px solid var(--d-divider)" }}>
          <span className="grid h-8 w-8 place-items-center overflow-hidden rounded-full" style={{ background: "var(--d-well)" }}>
            <CloudyPet pose={AVATAR} size={28} portrait kind={settings["pet.main"]} title="" />
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{user || t("launcher.you")}</span>
          <button
            type="button"
            aria-label={t("quick.settings")}
            onClick={() => launch("ms-settings:")}
            className="grid h-9 w-9 place-items-center rounded-[10px] outline-none transition-colors hover:bg-[var(--d-hover)] focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
          >
            <Settings size={16} aria-hidden />
          </button>
          <button
            type="button"
            aria-label={t("power.label")}
            aria-expanded={powerOpen}
            onClick={() => {
              setPowerOpen((o) => !o);
              setConfirming(null);
            }}
            className="grid h-9 w-9 place-items-center rounded-[10px] outline-none transition-colors hover:bg-[var(--d-hover)] focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
            style={{ background: powerOpen ? "var(--d-hover)" : undefined }}
          >
            <Power size={16} aria-hidden />
          </button>
        </div>

        <AnimatePresence>
          {powerOpen && (
            <motion.div
              role="menu"
              aria-label={t("power.label")}
              className="absolute bottom-[60px] right-3 w-[208px] rounded-[14px] p-1.5"
              style={{ background: "var(--d-popover-solid, var(--d-popover))", boxShadow: "inset 0 1px 0 var(--d-hl), 0 14px 32px -12px rgb(0 0 0 / 0.45), 0 0 0 1px var(--d-divider)" }}
              initial={{ opacity: 0, y: 6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, transition: { duration: 0.1 } }}
              transition={{ type: "spring", stiffness: 520, damping: 34 }}
            >
              {(
                [
                  ["lock", <Lock key="l" size={14} />, "power.lock"],
                  ["sleep", <Moon key="s" size={14} />, "power.sleep"],
                  ["signout", <LogOut key="o" size={14} />, "power.signout"],
                  ["restart", <RotateCw key="r" size={14} />, "power.restart"],
                  ["shutdown", <Power key="d" size={14} />, "power.shutdown"],
                ] as const
              ).map(([action, icon, label]) => {
                const asking = confirming === action;
                return (
                  <button
                    key={action}
                    type="button"
                    role="menuitem"
                    onClick={() => power(action)}
                    className="dock-menu-item"
                    style={asking ? { background: "#e5484d", color: "#fff" } : undefined}
                  >
                    <span className="grid w-4 place-items-center opacity-80" aria-hidden>
                      {icon}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{asking ? t(CONFIRM[action]!) : t(label)}</span>
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}

function ResultRow({
  app,
  selected,
  pinned,
  pinLabel,
  onHover,
  onOpen,
  onPin,
}: {
  app: IndexedApp;
  selected: boolean;
  pinned: boolean;
  pinLabel: string;
  onHover: () => void;
  onOpen: () => void;
  onPin: () => void;
}) {
  const icon = useIcon(app.target);
  return (
    <li role="option" aria-selected={selected} className="relative">
      <button
        type="button"
        onMouseEnter={onHover}
        onClick={onOpen}
        className="flex h-11 w-full items-center gap-3 rounded-[12px] px-2 text-start text-[13.5px] font-medium outline-none"
        style={{ background: selected ? "var(--d-hover)" : undefined }}
      >
        {icon ? <img src={icon} alt="" className="h-7 w-7" draggable={false} /> : <span className={icon === undefined ? "dock-skeleton h-7 w-7" : "h-7 w-7 rounded-[8px]"} style={icon === null ? { background: "var(--d-well)" } : undefined} />}
        <span className="min-w-0 flex-1 truncate pe-9">{app.name}</span>
      </button>
      <button
        type="button"
        aria-label={`${pinLabel}: ${app.name}`}
        aria-pressed={pinned}
        title={pinLabel}
        onMouseEnter={onHover}
        onClick={onPin}
        className="absolute end-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-[10px] outline-none transition-transform hover:bg-[var(--d-hover)] active:scale-90 focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
        style={{ color: pinned ? "var(--d-accent)" : undefined, opacity: pinned || selected ? 1 : 0.55 }}
      >
        {pinned ? <PinOff size={15} /> : <Pin size={15} />}
      </button>
    </li>
  );
}

function PinnedTile({ app }: { app: DockApp }) {
  const icon = useIcon(app.icon);
  return (
    <button
      type="button"
      onClick={() => {
        void invoke("dock_app_click", { id: app.id }).catch(() => undefined);
        void invoke("launcher_hide");
      }}
      className="flex h-[72px] flex-col items-center justify-center gap-1.5 rounded-[12px] px-1 outline-none transition-[background-color,transform] hover:bg-[var(--d-hover)] active:scale-95 focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
    >
      {icon ? <img src={icon} alt="" className="h-8 w-8" draggable={false} /> : <span className="dock-skeleton h-8 w-8" />}
      <span className="w-full truncate text-center text-[11px] font-medium">{app.name}</span>
    </button>
  );
}

function Toggle({
  label,
  icon,
  on,
  onChange,
  busy,
  disabled,
  note,
}: {
  label: string;
  icon: React.ReactNode;
  on: boolean;
  onChange: (on: boolean) => void;
  busy?: boolean;
  disabled?: boolean;
  note?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-busy={busy}
      disabled={disabled || busy}
      title={note}
      onClick={() => onChange(!on)}
      className="flex h-12 items-center gap-2.5 rounded-[14px] px-2 text-start text-[12.5px] font-semibold outline-none transition-[background-color,color,transform] hover:bg-[var(--d-hover)] active:scale-[0.97] focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
      style={{ background: "var(--d-well)", opacity: disabled ? 0.45 : busy ? 0.75 : 1 }}
    >
      {/* macOS Control Center: the round icon carries the on/off colour. */}
      <span
        aria-hidden
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full transition-colors"
        style={on ? { background: "var(--d-accent)", color: "var(--d-on-accent)" } : { background: "var(--d-hover)" }}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

function ActionTile({ label, icon, onClick }: { label: string; icon: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-12 items-center gap-2.5 rounded-[14px] px-2 text-start text-[12.5px] font-semibold outline-none transition-[background-color,transform] hover:bg-[var(--d-hover)] active:scale-[0.97] focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
      style={{ background: "var(--d-well)" }}
    >
      <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full" style={{ background: "var(--d-hover)" }}>
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

type Tr = (k: StringKey, v?: Record<string, string | number>) => string;

/**
 * Sends only the newest value and never two at once, so a slow device
 * (screen brightness over WMI/DDC) can't apply an old value last.
 */
function useLatest(send: (v: number) => Promise<unknown>) {
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });
  const q = useRef<{ busy: boolean; next: number | null }>({ busy: false, next: null });
  return useCallback((v: number) => {
    const st = q.current;
    if (st.busy) {
      st.next = v;
      return;
    }
    const run = (x: number) => {
      st.busy = true;
      void sendRef.current(x)
        .catch(() => undefined)
        .finally(() => {
          st.busy = false;
          const n = st.next;
          st.next = null;
          if (n !== null) run(n);
        });
    };
    run(v);
  }, []);
}

/** One macOS Control Center slider row: round button, thick track, value. */
function Level({
  label,
  value,
  off,
  offLabel,
  button,
  onSet,
}: {
  label: string;
  value: number | null;
  off?: boolean;
  offLabel?: string;
  button: React.ReactNode;
  onSet: (v: number) => void;
}) {
  const [live, setLive] = useState<number | null>(null);
  const shown = live ?? value ?? 0;
  const set = (v: number, final: boolean) => {
    const n = Math.round(Math.min(100, Math.max(0, v)));
    setLive(final ? null : n);
    onSet(n);
  };
  return (
    <div className="mb-1.5 rounded-[14px] px-3 pb-3 pt-2.5" style={{ background: "var(--d-well)" }}>
      <p className="pb-2 text-[12px] font-semibold">{label}</p>
      <div className="flex items-center gap-2.5">
        {button}
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={shown}
          disabled={value === null}
          aria-label={label}
          aria-valuetext={off && offLabel ? offLabel : `${shown}%`}
          onChange={(e) => set(Number(e.target.value), false)}
          onPointerUp={(e) => set(Number((e.target as HTMLInputElement).value), true)}
          onKeyUp={(e) => set(Number((e.target as HTMLInputElement).value), true)}
          onWheel={(e) => set(shown + (e.deltaY < 0 ? 2 : -2), true)}
          className="dock-slider min-w-0 flex-1"
          style={{ ["--fill" as string]: `${off ? 0 : shown}%` }}
        />
        <span className="dock-num w-9 shrink-0 text-end text-[12px] font-semibold">{value === null ? "—" : off && offLabel ? offLabel : `${shown}%`}</span>
      </div>
    </div>
  );
}

const roundBtn =
  "grid h-7 w-7 shrink-0 place-items-center rounded-full outline-none transition-transform active:scale-90 focus-visible:shadow-[0_0_0_2px_var(--d-accent)]";

/** Sound: drag, click, wheel or arrow keys set 0–100; the speaker mutes. */
function SoundSlider({ t, volume, muted }: { t: Tr; volume: number | null; muted: boolean }) {
  const send = useLatest((v) => invoke("dock_volume", { set: v / 100 }));
  const shown = volume ?? 0;
  const Icon = muted || shown === 0 ? VolumeX : shown < 50 ? Volume1 : Volume2;
  return (
    <Level
      label={t("launcher.sound")}
      value={volume}
      off={muted}
      offLabel={t("stats.off")}
      onSet={send}
      button={
        <button
          type="button"
          aria-label={muted ? t("stats.unmute") : t("launcher.mute")}
          aria-pressed={muted}
          onClick={() => void invoke("dock_volume", { toggleMute: true }).catch(() => undefined)}
          className={roundBtn}
          style={{ background: "var(--d-hover)" }}
        >
          <Icon size={14} aria-hidden />
        </button>
      }
    />
  );
}

/** Display brightness, when Windows can change it for this screen. */
function BrightnessSlider({ t, value, onChange }: { t: Tr; value: number; onChange: (v: number) => void }) {
  const send = useLatest((v) => invoke<number>("dock_brightness_set", { value: v }).then(onChange));
  return (
    <Level
      label={t("launcher.brightness")}
      value={value}
      onSet={send}
      button={
        <span className={roundBtn} style={{ background: "var(--d-hover)" }} aria-hidden>
          <Sun size={14} />
        </span>
      }
    />
  );
}
