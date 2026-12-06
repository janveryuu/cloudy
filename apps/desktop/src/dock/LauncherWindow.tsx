import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Search, Settings, Sparkles } from "lucide-react";
import { CloudyPet, PetEngine } from "@cloudy/pet-rig";
import "./dock.css";
import { useSettings } from "../lib/settings";
import { isTauri } from "../lib/agents";
import { dockTheme, glassVariant, themeVars } from "./themes";
import { useDockApps, useIcon, type DockApp } from "./useDock";
import { rank } from "./search";

interface IndexedApp {
  name: string;
  target: string;
}

const AVATAR = new PetEngine().tick(0);

/**
 * Cloudy's start menu. Type to search every installed app; otherwise shows
 * your pinned apps and quick settings. Esc or clicking away closes it.
 */
export function LauncherWindow() {
  const [settings, set] = useSettings();
  const theme = glassVariant(dockTheme(settings["dock.theme"]), 0.7);
  const apps = useDockApps();
  const [index, setIndex] = useState<IndexedApp[] | null>(null);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const [user, setUser] = useState("");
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
    const un = listen("launcher://open", () => {
      setQuery("");
      setSel(0);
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
  const pinned = useMemo(() => (apps ?? []).filter((a) => a.pinned).slice(0, 15), [apps]);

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
    <div className="dock-root h-full w-full p-2" style={themeVars(theme) as CSSProperties} data-theme={theme.id}>
      <motion.div
        key={openKey}
        className="dock-popover relative flex h-full flex-col overflow-hidden"
        style={{ position: "relative", borderRadius: 22 }}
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
              placeholder="Search apps"
              aria-label="Search apps"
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
              <motion.ul key="results" role="listbox" aria-label="Apps" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
                {index === null &&
                  Array.from({ length: 5 }, (_, i) => (
                    <li key={i} className="flex h-11 items-center gap-3 px-2">
                      <span className="dock-skeleton h-7 w-7" />
                      <span className="dock-skeleton h-3 w-40" />
                    </li>
                  ))}
                {index !== null && results.length === 0 && (
                  <li className="px-2 py-6 text-center text-[13px]" style={{ opacity: 0.65 }}>
                    No apps match “{query.trim()}”.
                  </li>
                )}
                {results.map((r, i) => (
                  <ResultRow key={r.target} app={r} selected={i === sel} onHover={() => setSel(i)} onOpen={() => launch(r.target)} />
                ))}
              </motion.ul>
            ) : (
              <motion.div key="home" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
                <h2 className="px-1 pb-2 text-[12px] font-semibold" style={{ opacity: 0.6 }}>
                  Pinned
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
                    Right-click an app on the dock and choose Pin to dock to see it here.
                  </p>
                ) : (
                  <div className="grid grid-cols-5 gap-1">
                    {pinned.map((a) => (
                      <PinnedTile key={a.id} app={a} />
                    ))}
                  </div>
                )}

                <h2 className="px-1 pb-2 pt-4 text-[12px] font-semibold" style={{ opacity: 0.6 }}>
                  Quick settings
                </h2>
                <div className="grid grid-cols-2 gap-1.5 pb-3">
                  <Toggle label="Liquid bulge" icon={<Sparkles size={15} />} on={settings["dock.bulge"] !== "0"} onChange={(on) => set("dock.bulge", on ? "1" : "0")} />
                  <ActionTile label="Windows settings" icon={<Settings size={15} />} onClick={() => launch("ms-settings:")} />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="flex h-14 items-center gap-2.5 px-4" style={{ borderTop: "1px solid var(--d-divider)" }}>
          <span className="grid h-8 w-8 place-items-center overflow-hidden rounded-full" style={{ background: "var(--d-well)" }}>
            <CloudyPet pose={AVATAR} size={28} portrait kind={settings["pet.main"]} title="" />
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{user || "You"}</span>
          <button
            type="button"
            aria-label="Windows settings"
            onClick={() => launch("ms-settings:")}
            className="grid h-9 w-9 place-items-center rounded-[10px] outline-none transition-colors hover:bg-[var(--d-hover)] focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
          >
            <Settings size={16} aria-hidden />
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function ResultRow({ app, selected, onHover, onOpen }: { app: IndexedApp; selected: boolean; onHover: () => void; onOpen: () => void }) {
  const icon = useIcon(app.target);
  return (
    <li role="option" aria-selected={selected}>
      <button
        type="button"
        onMouseEnter={onHover}
        onClick={onOpen}
        className="flex h-11 w-full items-center gap-3 rounded-[12px] px-2 text-left text-[13.5px] font-medium outline-none"
        style={{ background: selected ? "var(--d-hover)" : undefined }}
      >
        {icon ? <img src={icon} alt="" className="h-7 w-7" draggable={false} /> : <span className={icon === undefined ? "dock-skeleton h-7 w-7" : "h-7 w-7 rounded-[8px]"} style={icon === null ? { background: "var(--d-well)" } : undefined} />}
        <span className="min-w-0 flex-1 truncate">{app.name}</span>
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

function Toggle({ label, icon, on, onChange }: { label: string; icon: React.ReactNode; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="flex h-12 items-center gap-2.5 rounded-[14px] px-3 text-left text-[12.5px] font-semibold outline-none transition-[background-color,color,transform] active:scale-[0.97] focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
      style={{ background: on ? "var(--d-accent)" : "var(--d-well)", color: on ? "var(--d-on-accent)" : undefined }}
    >
      <span aria-hidden>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

function ActionTile({ label, icon, onClick }: { label: string; icon: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-12 items-center gap-2.5 rounded-[14px] px-3 text-left text-[12.5px] font-semibold outline-none transition-[background-color,transform] hover:bg-[var(--d-hover)] active:scale-[0.97] focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
      style={{ background: "var(--d-well)" }}
    >
      <span aria-hidden>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}
