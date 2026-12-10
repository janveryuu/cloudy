import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AppWindow, Check, FolderOpen, ImagePlus, LogOut, Maximize2, Minimize2, PawPrint, Plus, Power, RotateCcw, Search, Sparkles, X } from "lucide-react";
import "./dock.css";
import { useSettings } from "../lib/settings";
import { useT, type StringKey } from "../lib/i18n";
import { isTauri } from "../lib/agents";
import { DOCK_THEMES, dockTheme, themeVars, type DockTheme } from "./themes";
import { glassMenuTheme, useAcrylic, useSystemDark } from "./glass";
import { useDockApps, useIcon, useTrayIcons, type DockApp, type TrayItem } from "./useDock";
import { AppIcon } from "./AppIcon";
import { rank } from "./search";

type T = (k: StringKey, v?: Record<string, string | number>) => string;
type Kind = "bar" | "start" | "app" | "tray" | "more" | "add";
interface OpenPayload {
  kind: Kind;
  appId: string | null;
  dock: string;
}
interface IndexedApp {
  name: string;
  target: string;
}

/** A system file dialog is open: it takes focus, which must not close the menu. */
let dialogs = 0;
function withDialog<T>(p: Promise<T>): Promise<T> {
  dialogs++;
  return p.finally(() => dialogs--);
}

const TRAY_COLS = 5;
const TRAY_CELL = 40;
const MAX_APPS = ["0", "4", "6", "8", "10", "12", "16"] as const;
const WIDTH: Record<Kind, number> = { bar: 248, start: 236, app: 240, tray: 0, more: 0, add: 420 };

/** Every dock menu, in its own window above the dock (see popover.rs). */
export function DockMenuWindow() {
  const [settings, set] = useSettings();
  const t = useT();
  const dark = useSystemDark();
  const base = dockTheme(settings["dock.theme"]);
  const theme = glassMenuTheme(base, dark);
  const acrylic = useAcrylic(base, dark);
  const apps = useDockApps();
  const tray = useTrayIcons();
  const [open, setOpen] = useState<OpenPayload | null>(null);
  const [openKey, setOpenKey] = useState(0);
  const [maxH, setMaxH] = useState<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const close = () => {
    setOpen(null);
    void invoke("dock_menu_hide").catch(() => undefined);
  };

  useEffect(() => {
    if (!isTauri()) return;
    const un = listen<OpenPayload>("dockmenu://open", ({ payload }) => {
      setMaxH(null);
      setOpen(payload);
      setOpenKey((k) => k + 1);
    });
    const unFocus = getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (!focused && dialogs === 0) {
        setOpen(null);
        void invoke("dock_menu_hide").catch(() => undefined);
      }
    });
    return () => {
      void un.then((f) => f());
      void unFocus.then((f) => f());
    };
  }, []);

  // Hidden overflow apps and tray icons: how wide the grid is.
  const maxApps = Number(settings["dock.maxApps"]) || 0;
  const overflow = useMemo(() => {
    const list = apps ?? [];
    const pinned = list.filter((a) => a.pinned);
    const running = list.filter((a) => !a.pinned);
    const pinCap = maxApps ? Math.min(pinned.length, maxApps) : pinned.length;
    const runCap = maxApps ? Math.max(0, maxApps - pinCap) : running.length;
    return [...pinned.slice(pinCap), ...running.slice(runCap)];
  }, [apps, maxApps]);
  const kind = open?.kind;
  const gridCount = kind === "tray" ? tray.length : kind === "more" ? overflow.length : 0;
  const width = kind === "tray" || kind === "more" ? Math.min(TRAY_COLS, Math.max(gridCount, 3)) * TRAY_CELL + 16 : kind ? WIDTH[kind] : 240;

  // Measure the content, then let the core size and place the window.
  useLayoutEffect(() => {
    if (!open || !bodyRef.current) return;
    const el = bodyRef.current;
    const fit = () => {
      void invoke<number>("dock_menu_fit", { width, height: el.scrollHeight })
        .then((h) => setMaxH(h))
        .catch(() => undefined);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el.firstElementChild ?? el);
    return () => ro.disconnect();
  }, [open, openKey, width]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = Array.from(bodyRef.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? []);
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  const app = open?.appId ? (apps ?? []).find((a) => a.id === open.appId) : undefined;

  return (
    <div className="dock-root h-full w-full" style={themeVars(theme) as CSSProperties} data-theme={theme.id} data-acrylic={acrylic} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
      <div className="dock-sheet">
        <div ref={bodyRef} className="h-full overflow-y-auto overscroll-contain" style={{ maxHeight: maxH ?? undefined }}>
          <div key={openKey} className="p-[5px]" role="menu" aria-label={t("dock.label")}>
            {kind === "bar" && <BarMenu t={t} theme={base} set={set} bulge={settings["dock.bulge"] !== "0"} magnify={settings["dock.magnify"] !== "0"} maxApps={maxApps} position={settings["dock.position"] || "bottom"} openAdd={() => open && setOpen({ ...open, kind: "add" })} close={close} />}
            {kind === "start" && <StartMenu t={t} settings={settings} set={set} close={close} />}
            {kind === "app" && app && <AppMenu t={t} app={app} close={close} />}
            {kind === "app" && !app && <p className="px-2 py-1.5 text-[12.5px]" style={{ opacity: 0.65 }}>{t("app.gone")}</p>}
            {kind === "tray" && <TrayMenu t={t} items={tray} close={close} />}
            {kind === "more" && (
              <div className="grid" style={{ gridTemplateColumns: `repeat(${Math.min(TRAY_COLS, Math.max(overflow.length, 3))}, ${TRAY_CELL}px)` }}>
                {overflow.map((a) => (
                  <div key={a.id} className="flex justify-center" style={{ width: TRAY_CELL }}>
                    <AppIcon
                      app={a}
                      reducedMotion
                      onActivate={() => {
                        void invoke("dock_app_click", { id: a.id }).catch(() => undefined);
                        close();
                      }}
                      onContextMenu={() => open && setOpen({ ...open, kind: "app", appId: a.id })}
                      onHover={noHover}
                    />
                  </div>
                ))}
              </div>
            )}
            {kind === "add" && <AddApps t={t} />}
          </div>
        </div>
      </div>
    </div>
  );
}

const noHover = () => undefined;

// ------------------------------------------------------------------ pieces

function MenuItem({ icon, label, onClick, disabled, checked }: { icon?: React.ReactNode; label: string; onClick: () => void; disabled?: boolean; checked?: boolean }) {
  return (
    <button type="button" role={checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={checked} className="dock-menu-item" disabled={disabled} onClick={onClick}>
      <span className="grid w-4 place-items-center" aria-hidden>
        {checked ? <Check size={13} strokeWidth={2.6} /> : checked === false ? null : icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

const Sep = () => <div role="separator" className="mx-2 my-[5px] h-px" style={{ background: "var(--d-divider)" }} />;
const Heading = ({ children }: { children: React.ReactNode }) => (
  <p className="truncate px-2 pb-1 pt-1 text-[11.5px] font-semibold" style={{ color: "var(--d-muted)" }}>
    {children}
  </p>
);

function TrayMenu({ t, items, close }: { t: T; items: TrayItem[]; close: () => void }) {
  const [hover, setHover] = useState<TrayItem | null>(null);
  const lastClick = useRef<{ key: string; at: number } | null>(null);
  const closeTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  const send = (item: TrayItem, button: "left" | "right" | "double", el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    void invoke("dock_tray_click", { key: item.key, button, x: r.left + r.width / 2, y: r.top + r.height / 2 }).catch(() => undefined);
  };
  if (!items.length) return <p className="px-2 py-1.5 text-[12.5px]" style={{ opacity: 0.65 }}>{t("tray.empty")}</p>;
  return (
    <div>
      <div className="grid" style={{ gridTemplateColumns: `repeat(${Math.min(TRAY_COLS, Math.max(items.length, 3))}, ${TRAY_CELL}px)` }}>
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            role="menuitem"
            aria-label={item.tip || t("tray.unnamed")}
            className="dock-item"
            style={{ width: TRAY_CELL, height: TRAY_CELL - 4 }}
            onPointerEnter={() => setHover(item)}
            onPointerLeave={() => setHover((h) => (h?.key === item.key ? null : h))}
            onClick={(e) => {
              const now = performance.now();
              const prev = lastClick.current;
              window.clearTimeout(closeTimer.current);
              if (prev && prev.key === item.key && now - prev.at < 420) {
                lastClick.current = null;
                send(item, "double", e.currentTarget);
                close();
                return;
              }
              lastClick.current = { key: item.key, at: now };
              send(item, "left", e.currentTarget);
              closeTimer.current = window.setTimeout(close, 420);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              send(item, "right", e.currentTarget);
              close();
            }}
          >
            {item.icon && <img src={item.icon} alt="" width={20} height={20} draggable={false} className="pointer-events-none block" style={{ width: 20, height: 20 }} />}
          </button>
        ))}
      </div>
      <div className="truncate px-1.5 pt-1 text-[11.5px] font-medium" style={{ color: "var(--d-muted)", minHeight: 18 }}>
        {hover ? hover.tip || t("tray.unnamed") : t("tray.hint")}
      </div>
    </div>
  );
}

function AppMenu({ t, app, close }: { t: T; app: DockApp; close: () => void }) {
  const act = (action: string) => {
    close();
    void invoke("dock_app_action", { id: app.id, action }).catch(() => undefined);
  };
  return (
    <>
      <Heading>{app.name}</Heading>
      {app.windows.slice(0, 12).map((w) => (
        <MenuItem
          key={w.hwnd}
          label={w.title}
          icon={<span className="block h-1.5 w-1.5 rounded-full" style={{ background: "currentColor", opacity: w.minimized ? 0.35 : 0.9 }} />}
          onClick={() => {
            close();
            void invoke("dock_window_focus", { hwnd: w.hwnd });
          }}
        />
      ))}
      {app.windows.length > 0 && <Sep />}
      <MenuItem icon={<Plus size={13} />} label={app.running ? t("app.openNew") : t("app.open")} onClick={() => act("new")} />
      <MenuItem label={t("app.keep")} checked={app.pinned} onClick={() => act(app.pinned ? "unpin" : "pin")} />
      {app.running && (
        <>
          <Sep />
          <MenuItem icon={<X size={13} />} label={app.windows.length > 1 ? t("app.closeAll") : t("app.quit")} onClick={() => act("close")} />
        </>
      )}
    </>
  );
}

function StartMenu({ t, settings, set, close }: { t: T; settings: ReturnType<typeof useSettings>[0]; set: ReturnType<typeof useSettings>[1]; close: () => void }) {
  const hasImage = settings["dock.startImage"] !== "";
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  return (
    <>
      <MenuItem
        icon={<ImagePlus size={13} />}
        label={picking ? t("start.choosing") : t("start.choose")}
        disabled={picking}
        onClick={() => {
          setPicking(true);
          setError(null);
          withDialog(invoke<string | null>("dock_pick_start_image"))
            .then((name) => name && close())
            .catch((e: unknown) => setError(String(e)))
            .finally(() => setPicking(false));
        }}
      />
      <MenuItem icon={<Maximize2 size={13} />} label={t("start.fill")} checked={hasImage ? settings["dock.startFit"] !== "whole" : undefined} disabled={!hasImage} onClick={() => set("dock.startFit", "fill")} />
      <MenuItem icon={<Minimize2 size={13} />} label={t("start.whole")} checked={hasImage ? settings["dock.startFit"] === "whole" : undefined} disabled={!hasImage} onClick={() => set("dock.startFit", "whole")} />
      {hasImage && (
        <MenuItem
          icon={<PawPrint size={13} />}
          label={t("start.pet")}
          onClick={() => {
            set("dock.startImage", "");
            close();
          }}
        />
      )}
      <Sep />
      <MenuItem
        icon={<RotateCcw size={13} />}
        label={t("start.reset")}
        disabled={settings["dock.startWidth"] === "48"}
        onClick={() => {
          set("dock.startWidth", "48");
          close();
        }}
      />
      {error && (
        <p role="alert" className="px-2 pb-1 pt-1 text-[11.5px] leading-snug" style={{ color: "#e5484d" }}>
          {error}
        </p>
      )}
    </>
  );
}

function BarMenu({
  t,
  theme,
  set,
  bulge,
  magnify,
  maxApps,
  position,
  openAdd,
  close,
}: {
  t: T;
  theme: DockTheme;
  set: ReturnType<typeof useSettings>[1];
  bulge: boolean;
  magnify: boolean;
  maxApps: number;
  position: string;
  openAdd: () => void;
  close: () => void;
}) {
  return (
    <>
      <Heading>{t("bar.theme", { name: theme.label })}</Heading>
      <div className="grid grid-cols-5 gap-1.5 px-2 pb-2 pt-0.5" role="radiogroup" aria-label={t("bar.theme", { name: theme.label })}>
        {DOCK_THEMES.map((d) => (
          <button
            key={d.id}
            type="button"
            role="radio"
            aria-checked={d.id === theme.id}
            aria-label={d.label}
            title={d.label}
            onClick={() => set("dock.theme", d.id)}
            className="relative grid h-7 place-items-center rounded-full outline-none transition-transform active:scale-90 focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
            style={{
              background: d.id === "glass" ? "linear-gradient(135deg, rgb(255 255 255 / 0.85), rgb(180 200 230 / 0.55))" : d.fill,
              boxShadow: d.id === theme.id ? "0 0 0 2px var(--d-accent)" : `inset 0 1px 0 rgb(255 255 255 / ${d.highlight}), inset 0 0 0 1px rgb(0 0 0 / 0.1)`,
            }}
          >
            {d.id === theme.id && <Check size={12} strokeWidth={3} style={{ color: d.id === "glass" ? "#14161a" : d.text }} aria-hidden />}
          </button>
        ))}
      </div>
      <Sep />
      <MenuItem label={t("dock.magnify")} checked={magnify} onClick={() => set("dock.magnify", magnify ? "0" : "1")} />
      <MenuItem label={t("dock.bulge")} checked={bulge} onClick={() => set("dock.bulge", bulge ? "0" : "1")} />
      <MenuItem icon={<AppWindow size={13} />} label={t("bar.addApps")} onClick={openAdd} />
      <Heading>{t("dock.position")}</Heading>
      <div className="flex gap-1 px-2 pb-1.5" role="radiogroup" aria-label={t("dock.position")}>
        {(["left", "bottom", "right"] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={position === v}
            onClick={() => set("dock.position", v)}
            className="h-6 min-w-0 flex-1 rounded-[6px] text-[11.5px] font-semibold outline-none transition-transform active:scale-90 focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
            style={position === v ? { background: "var(--d-accent)", color: "var(--d-on-accent)" } : { background: "var(--d-well)" }}
          >
            {t(v === "left" ? "dock.posLeft" : v === "right" ? "dock.posRight" : "dock.posBottom")}
          </button>
        ))}
      </div>
      <Heading>{t("bar.maxApps")}</Heading>
      <div className="flex gap-1 px-2 pb-1.5" role="radiogroup" aria-label={t("bar.maxApps")}>
        {MAX_APPS.map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={String(maxApps) === v}
            onClick={() => set("dock.maxApps", v)}
            className="dock-num h-6 min-w-0 flex-1 rounded-[6px] text-[11.5px] font-semibold outline-none transition-transform active:scale-90 focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
            style={String(maxApps) === v ? { background: "var(--d-accent)", color: "var(--d-on-accent)" } : { background: "var(--d-well)" }}
          >
            {v === "0" ? t("bar.maxAll") : v}
          </button>
        ))}
      </div>
      <Sep />
      <MenuItem icon={<Sparkles size={13} />} label={t("bar.settings")} onClick={() => {
        close();
        void invoke("open_window", { label: "home" }).catch(() => undefined);
      }} />
      <MenuItem
        icon={<Power size={13} />}
        label={t("bar.off")}
        onClick={() => {
          close();
          set("dock.enabled", "0");
        }}
      />
      <MenuItem
        icon={<LogOut size={13} />}
        label={t("bar.quit")}
        onClick={() => {
          close();
          void invoke("dock_restore_quit");
        }}
      />
    </>
  );
}

// ------------------------------------------------------------------ Add to Dock

/** Every installed app with a one-click add/remove, plus any file or folder. */
function AddApps({ t }: { t: T }) {
  const [index, setIndex] = useState<IndexedApp[] | null>(null);
  const [query, setQuery] = useState("");
  const [pinned, setPinned] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadPins = () => void invoke<string[]>("dock_pinned_targets").then((k) => setPinned(new Set(k))).catch(() => undefined);
  useEffect(() => {
    void invoke<IndexedApp[]>("dock_app_index").then(setIndex).catch(() => setIndex([]));
    loadPins();
    for (const ms of [30, 150]) window.setTimeout(() => inputRef.current?.focus(), ms);
  }, []);

  const list = useMemo(() => {
    if (!index) return null;
    return query.trim() ? rank(index, query, 60) : [...index].sort((a, b) => a.name.localeCompare(b.name));
  }, [index, query]);
  const isPinned = (a: IndexedApp) => pinned.has(a.target) || pinned.has(a.name.toLowerCase());
  const toggle = (a: IndexedApp) => {
    const on = !isPinned(a);
    // Optimistic: flip now, settle with what the core stored.
    setPinned((k) => {
      const n = new Set(k);
      if (on) n.add(a.target);
      else {
        n.delete(a.target);
        n.delete(a.name.toLowerCase());
      }
      return n;
    });
    void invoke("dock_pin_toggle", { target: a.target })
      .catch((e: unknown) => setNotice(String(e)))
      .finally(loadPins);
  };
  const browse = () => {
    setBusy(true);
    setNotice(null);
    withDialog(invoke<string | null>("dock_pin_pick"))
      .then((name) => name && setNotice(t("add.added", { name })))
      .catch((e: unknown) => setNotice(String(e)))
      .finally(() => {
        setBusy(false);
        loadPins();
      });
  };

  return (
    <div className="flex flex-col" style={{ height: 440 }}>
      <div className="flex items-center gap-2 px-2 pb-2 pt-1">
        <p className="flex-1 text-[13px] font-semibold">{t("add.title")}</p>
        <button type="button" role="menuitem" onClick={browse} disabled={busy} className="flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-[12px] font-semibold outline-none transition-transform active:scale-95 focus-visible:shadow-[0_0_0_2px_var(--d-accent)] disabled:opacity-50" style={{ background: "var(--d-well)" }}>
          <FolderOpen size={13} aria-hidden />
          {busy ? t("start.choosing") : t("add.browse")}
        </button>
      </div>
      <label className="mx-2 mb-2 flex h-8 items-center gap-2 rounded-[8px] px-2.5" style={{ background: "var(--d-well)" }}>
        <Search size={14} aria-hidden style={{ color: "var(--d-muted)" }} />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("add.search")}
          aria-label={t("add.search")}
          className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--d-muted)]"
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      {notice && (
        <p role="status" className="px-2.5 pb-1.5 text-[11.5px] leading-snug" style={{ color: "var(--d-muted)" }}>
          {notice}
        </p>
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto px-1" role="listbox" aria-label={t("add.title")}>
        {list === null &&
          Array.from({ length: 8 }, (_, i) => (
            <li key={i} className="flex h-9 items-center gap-2.5 px-2">
              <span className="dock-skeleton h-6 w-6" />
              <span className="dock-skeleton h-3 w-40" />
            </li>
          ))}
        {list?.length === 0 && (
          <li className="px-2 py-6 text-center text-[12.5px]" style={{ color: "var(--d-muted)" }}>
            {t("launcher.none", { q: query.trim() })}
          </li>
        )}
        {list?.map((a) => <AddRow key={a.target} app={a} on={isPinned(a)} onToggle={() => toggle(a)} t={t} />)}
      </ul>
    </div>
  );
}

function AddRow({ app, on, onToggle, t }: { app: IndexedApp; on: boolean; onToggle: () => void; t: T }) {
  const icon = useIcon(app.target);
  return (
    <li role="option" aria-selected={on}>
      <button type="button" onClick={onToggle} aria-pressed={on} className="flex h-9 w-full items-center gap-2.5 rounded-[7px] px-2 text-start text-[13px] outline-none hover:bg-[var(--d-hover)] focus-visible:shadow-[0_0_0_2px_var(--d-accent)]">
        {icon ? <img src={icon} alt="" className="h-6 w-6" draggable={false} /> : <span className={icon === undefined ? "dock-skeleton h-6 w-6" : "h-6 w-6 rounded-[6px]"} style={icon === null ? { background: "var(--d-well)" } : undefined} />}
        <span className="min-w-0 flex-1 truncate">{app.name}</span>
        <span
          className="grid h-5 w-5 place-items-center rounded-full transition-colors"
          style={on ? { background: "var(--d-accent)", color: "var(--d-on-accent)" } : { boxShadow: "inset 0 0 0 1.5px var(--d-muted)" }}
          aria-label={on ? t("app.unpin") : t("app.pin")}
        >
          {on ? <Check size={12} strokeWidth={3} aria-hidden /> : <Plus size={12} strokeWidth={2.6} aria-hidden style={{ color: "var(--d-muted)" }} />}
        </span>
      </button>
    </li>
  );
}
