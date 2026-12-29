import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Monitor, Moon, Square, Sun, X, Sparkles, Coins, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { CloudyPet, PetEngine } from "@cloudy/pet-rig";
import { isTauri } from "../lib/agents";
import { useSettings, type HomeLook, petName } from "../lib/settings";
import { useGame } from "../lib/game";
import { useAccount } from "../components/AccountSection";
import { useResolvedLook } from "./useLook";
import { useCompanions } from "./companions";
import { FULL_BLEED, NAV, isSection, type Section } from "./nav";
import { Segmented, Skeleton } from "./ui";
import { SignIn } from "./SignIn";
import { Setup } from "./Setup";
import { Overview } from "./pages/Overview";
import { PetPage } from "./pages/PetPage";
import { FocusPage } from "./pages/FocusPage";
import { AppearancePage, SettingsPage } from "./pages/SettingsPages";
import { AccountPage, AgentsPage, DataPage, HelpPage, RemindersPage } from "./pages/SimplePages";

const StoreWindow = lazy(() => import("../windows/StoreWindow").then((m) => ({ default: m.StoreWindow })));
const FarmWindow = lazy(() => import("../windows/FarmWindow").then((m) => ({ default: m.FarmWindow })));
const PetLab = lazy(() => import("../windows/PetLab").then((m) => ({ default: m.PetLab })));

const STILL = new PetEngine().tick(0);

/**
 * Cloudy Home: the big glass window that opens before the pet. First run goes
 * sign-in → setup → dashboard; afterwards it opens straight on the dashboard.
 */
export function HomeWindow() {
  const [settings, set, loaded] = useSettings();
  const maximized = useMaximized();
  const [section, setSection] = useState<Section>(() => {
    // Browser preview (pnpm dev) can deep-link: ?window=home&section=farm
    const s = isTauri() ? null : new URLSearchParams(location.search).get("section");
    return isSection(s) ? s : "overview";
  });
  const preview = isTauri() ? null : new URLSearchParams(location.search);

  // The core can open Home on a section (tray, menu, crash → help).
  useEffect(() => {
    if (!isTauri()) return;
    void invoke<string | null>("home_take_section")
      .then((s) => isSection(s) && setSection(s))
      .catch(() => undefined);
    const un = listen<string>("home://go", ({ payload }) => isSection(payload) && setSection(payload));
    return () => {
      void un.then((f) => f());
    };
  }, []);

  const stage =
    preview?.get("stage") ?? (!loaded ? "loading" : settings.onboarded === "1" ? "app" : settings["onboarding.step"] === "signin" ? "signin" : "setup");
  const look = useResolvedLook((preview?.get("look") as HomeLook | null) ?? settings["home.look"]);
  const hue = preview?.get("hue") ?? settings["home.theme"];
  const acrylic = useAcrylic(look === "dark");

  return (
    <div
      className="home-root relative flex h-full w-full flex-col overflow-hidden font-ui"
      data-look={look}
      data-hue={hue}
      data-acrylic={acrylic ? "on" : "off"}
    >
      <Backdrop />
      {!maximized && <ResizeEdges />}
      <TitleBar stage={stage} look={settings["home.look"]} setLook={(l) => set("home.look", l)} maximized={maximized} />

      <div className="relative z-[1] min-h-0 flex-1 px-3 pb-3">
        {stage === "loading" && <LoadingShell />}
        {stage === "signin" && <SignIn onDone={() => set("onboarding.step", "kind")} />}
        {stage === "setup" && <Setup />}
        {stage === "app" && <Suspense fallback={<LoadingShell />}><Dashboard section={section} go={setSection} /></Suspense>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ chrome

/** Ask the core for real Acrylic behind Home; falls back to painted glass. */
function useAcrylic(dark: boolean) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const ask = () =>
      void invoke<boolean>("home_set_glass", { dark })
        .then((ok) => alive && setOn(ok))
        .catch(() => alive && setOn(false));
    ask();
    // Battery saver / Windows transparency can change while Home is open.
    const w = getCurrentWindow();
    const un = w.onFocusChanged(({ payload }) => payload && ask());
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, [dark]);
  useEffect(() => {
    document.documentElement.dataset.acrylic = on ? "on" : "off";
  }, [on]);
  return on;
}

function useMaximized() {
  const [max, setMax] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    const w = getCurrentWindow();
    const check = () => void w.isMaximized().then(setMax).catch(() => undefined);
    check();
    const un = w.onResized(check);
    return () => {
      void un.then((f) => f());
    };
  }, []);
  return max;
}

/** Painted sakura backdrop: gradient + static soft blobs + a few petals. */
function Backdrop() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <div className="home-blob left-[-6%] top-[18%] h-[340px] w-[340px] opacity-70" />
      <div className="home-blob right-[4%] top-[-8%] h-[300px] w-[420px] opacity-50" />
      <div className="home-blob bottom-[-10%] right-[22%] h-[320px] w-[380px] opacity-60" />
      <Petal className="left-[30%] top-[9%] h-5 w-5 rotate-[24deg] opacity-60" />
      <Petal className="right-[12%] top-[38%] h-4 w-4 -rotate-[30deg] opacity-50" />
      <Petal className="bottom-[12%] left-[8%] h-6 w-6 rotate-[70deg] opacity-45" />
      <Petal className="bottom-[30%] right-[34%] h-3.5 w-3.5 rotate-[140deg] opacity-40" />
    </div>
  );
}

function Petal({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`absolute ${className}`}>
      <path d="M12 2c3.6 3 5.4 6.2 5.4 9.6A5.4 5.4 0 0 1 12 17a5.4 5.4 0 0 1-5.4-5.4C6.6 8.2 8.4 5 12 2Zm0 0 1.3 3.2L12 4.6l-1.3.6Z" fill="var(--petal)" />
    </svg>
  );
}

/** Undecorated windows need their own resize grips. */
function ResizeEdges() {
  if (!isTauri()) return null;
  type Dir = "North" | "South" | "East" | "West" | "NorthEast" | "NorthWest" | "SouthEast" | "SouthWest";
  const grip = (dir: Dir, cls: string) => (
    <div
      key={dir}
      className={`absolute z-50 ${cls}`}
      onMouseDown={(e) => {
        if (e.button === 0) void getCurrentWindow().startResizeDragging(dir).catch(() => undefined);
      }}
    />
  );
  return (
    <>
      {grip("North", "inset-x-3 top-0 h-1.5 cursor-ns-resize")}
      {grip("South", "inset-x-3 bottom-0 h-1.5 cursor-ns-resize")}
      {grip("West", "inset-y-3 left-0 w-1.5 cursor-ew-resize")}
      {grip("East", "inset-y-3 right-0 w-1.5 cursor-ew-resize")}
      {grip("NorthWest", "left-0 top-0 h-3 w-3 cursor-nwse-resize")}
      {grip("NorthEast", "right-0 top-0 h-3 w-3 cursor-nesw-resize")}
      {grip("SouthWest", "bottom-0 left-0 h-3 w-3 cursor-nesw-resize")}
      {grip("SouthEast", "bottom-0 right-0 h-3 w-3 cursor-nwse-resize")}
    </>
  );
}

function TitleBar({ stage, look, setLook, maximized }: { stage: string; look: HomeLook; setLook: (l: HomeLook) => void; maximized: boolean }) {
  const [settings] = useSettings();
  const [companions, launch] = useCompanions();
  const win = isTauri() ? getCurrentWindow() : null;
  const close = () => launch(true);
  return (
    <div className="relative z-[2] flex h-14 shrink-0 items-center gap-3 pl-5 pr-2" data-tauri-drag-region onDoubleClick={() => void win?.toggleMaximize()}>
      <div className="pointer-events-none flex items-center gap-2.5">
        <span className="grid h-8 w-8 place-items-center overflow-hidden rounded-[10px] bg-accent-soft">
          <CloudyPet pose={STILL} size={28} portrait kind={settings["pet.main"]} title={petName(settings)} classic={settings["pet.classic"]} />
        </span>
        <span className="text-[1.02rem] font-black tracking-[-0.02em]">Cloudy</span>
        <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[0.68rem] font-bold text-accent">Home</span>
      </div>
      <div className="flex-1" data-tauri-drag-region />
      <Segmented<HomeLook>
        size="sm"
        label="Home appearance"
        value={look}
        onChange={setLook}
        options={[
          { id: "light", label: "", hint: "Light", icon: <Sun size={15} aria-hidden /> },
          { id: "dark", label: "", hint: "Dark", icon: <Moon size={15} aria-hidden /> },
          { id: "system", label: "", hint: "Same as Windows", icon: <Monitor size={15} aria-hidden /> },
        ]}
      />
      {stage === "app" && companions && (
        companions.launched ? (
          <button type="button" onClick={close} className="btn-ghost h-9 rounded-[12px] px-3.5 text-[0.82rem] font-bold">
            Close Home
          </button>
        ) : (
          <button type="button" onClick={() => launch(true)} className="btn-accent flex h-9 items-center gap-1.5 rounded-[12px] px-4 text-[0.84rem] font-extrabold">
            <Sparkles size={15} aria-hidden /> Launch {petName(settings)}
          </button>
        )
      )}
      <div className="ml-1 flex items-center">
        <WinButton label="Minimize" onClick={() => void win?.minimize()}>
          <Minus size={16} />
        </WinButton>
        <WinButton label={maximized ? "Restore" : "Maximize"} onClick={() => void win?.toggleMaximize()}>
          {maximized ? <Copy size={13} className="scale-x-[-1]" /> : <Square size={13} />}
        </WinButton>
        <WinButton label="Close Home" danger onClick={close}>
          <X size={17} />
        </WinButton>
      </div>
    </div>
  );
}

function WinButton({ label, onClick, children, danger }: { label: string; onClick: () => void; children: ReactNode; danger?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`grid h-9 w-11 place-items-center rounded-[10px] text-muted transition-colors duration-150 hover:text-ink ${
        danger ? "hover:bg-[#e0335a] hover:!text-white" : "hover:bg-surface-2"
      }`}
    >
      <span aria-hidden>{children}</span>
    </button>
  );
}

function LoadingShell() {
  return (
    <div className="flex h-full gap-3" aria-busy="true" aria-label="Loading Cloudy Home">
      <div className="glass w-[248px] rounded-[22px] p-4">
        {Array.from({ length: 9 }, (_, i) => (
          <Skeleton key={i} className="mb-2 h-10" />
        ))}
      </div>
      <div className="glass flex-1 rounded-[22px] p-8">
        <Skeleton className="mb-4 h-10 w-72" />
        <div className="grid grid-cols-3 gap-4">
          <Skeleton className="col-span-2 h-56" />
          <Skeleton className="h-56" />
          <Skeleton className="h-40" />
          <Skeleton className="col-span-2 h-40" />
        </div>
      </div>
    </div>
  );
}

// --------------------------------------------------------------- dashboard

function Dashboard({ section, go }: { section: Section; go: (s: Section) => void }) {
  const full = FULL_BLEED.includes(section);
  const [settings, set] = useSettings();
  const narrow = useNarrow(1100);
  const rail = settings["home.sidebar"] === "rail" || narrow;
  const toggle = () => set("home.sidebar", settings["home.sidebar"] === "rail" ? "open" : "rail");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className="flex h-full gap-3">
      <Sidebar section={section} go={go} rail={rail} toggle={toggle} lockedRail={narrow} />
      <main className="glass relative min-w-0 flex-1 overflow-hidden rounded-[22px]">
        {/* Swap pages instantly with a short fade in: no exit wait, nothing to lag. */}
        <motion.div
          key={section}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.14, ease: "easeOut" }}
          className={`@container absolute inset-0 ${full ? (section === "lab" ? "overflow-auto" : "overflow-hidden") : "overflow-y-auto px-9 py-8"}`}
        >
          <Page section={section} go={go} />
        </motion.div>
      </main>
    </div>
  );
}

function Page({ section, go }: { section: Section; go: (s: Section) => void }) {
  switch (section) {
    case "overview":
      return <Overview go={go} />;
    case "pet":
      return <PetPage />;
    case "store":
      return <StoreWindow />;
    case "farm":
      return <FarmWindow />;
    case "lab":
      return <PetLab />;
    case "focus":
      return <FocusPage />;
    case "agents":
      return <AgentsPage />;
    case "reminders":
      return <RemindersPage />;
    case "appearance":
      return <AppearancePage />;
    case "settings":
      return <SettingsPage />;
    case "account":
      return <AccountPage />;
    case "data":
      return <DataPage go={go} />;
    case "help":
      return <HelpPage go={go} />;
  }
}

function useNarrow(px: number) {
  const [narrow, setNarrow] = useState(() => window.innerWidth < px);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < px);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [px]);
  return narrow;
}

function Sidebar({ section, go, rail, toggle, lockedRail }: { section: Section; go: (s: Section) => void; rail: boolean; toggle: () => void; lockedRail: boolean }) {
  const game = useGame();
  const account = useAccount();
  const [settings] = useSettings();
  return (
    <nav
      aria-label="Cloudy Home"
      className={`glass flex shrink-0 flex-col rounded-[22px] p-3 transition-[width] duration-[220ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${rail ? "w-[72px]" : "w-[248px]"}`}
    >
      <div className={`mb-1 flex ${rail ? "justify-center" : "justify-end"}`}>
        <button
          type="button"
          onClick={toggle}
          disabled={lockedRail}
          aria-label={rail ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
          title={lockedRail ? "Widen the window to expand" : rail ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
          className="grid h-9 w-9 place-items-center rounded-[11px] text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-ink active:scale-95 disabled:opacity-40"
        >
          {rail ? <PanelLeftOpen size={18} aria-hidden /> : <PanelLeftClose size={18} aria-hidden />}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pr-0.5">
        {NAV.map((g) => (
          <div key={g.group} className="mb-3">
            {rail ? (
              <div className="mx-auto mb-1.5 mt-1 h-px w-6 bg-[var(--glass-border)]" aria-hidden />
            ) : (
              <p className="mb-1 px-3 pt-1 text-[0.7rem] font-extrabold uppercase tracking-[0.16em] text-muted">{g.group}</p>
            )}
            <ul className="flex flex-col gap-0.5">
              {g.items.map((item) => {
                const on = item.id === section;
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={on ? "page" : undefined}
                      aria-label={rail ? item.label : undefined}
                      title={rail ? item.label : undefined}
                      onClick={() => go(item.id)}
                      className={`group flex h-10 w-full items-center gap-3 whitespace-nowrap rounded-[12px] text-[0.9rem] font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.98] ${
                        rail ? "justify-center px-0" : "px-3"
                      } ${on ? "nav-active text-ink" : "text-muted hover:bg-surface-2 hover:text-ink"}`}
                    >
                      <Icon size={18} aria-hidden className={`shrink-0 ${on ? "text-accent" : ""}`} />
                      {!rail && item.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() => go("account")}
        aria-label={rail ? "Account" : undefined}
        title={rail ? ((account?.signedIn && account.name) || "Local profile") : undefined}
        className={`glass-card glass-card-hover mt-2 flex items-center gap-3 !rounded-[16px] text-left ${rail ? "justify-center p-1.5" : "p-2.5"}`}
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-[12px] bg-accent-soft">
          <CloudyPet pose={STILL} size={34} portrait kind={settings["pet.main"]} title={petName(settings)} classic={settings["pet.classic"]} />
        </span>
        {!rail && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.86rem] font-extrabold">{account?.signedIn ? account.name : "Local profile"}</span>
              <span className="block text-[0.74rem] text-muted">{game ? `Level ${game.level}` : "Loading…"}</span>
            </span>
            <span className="flex items-center gap-1 text-[0.78rem] font-bold tabular-nums">
              <Coins size={14} className="text-[#d99a00]" aria-hidden />
              {game?.coins.toLocaleString() ?? "—"}
            </span>
          </>
        )}
      </button>
    </nav>
  );
}
