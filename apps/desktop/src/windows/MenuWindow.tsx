import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  Coins,
  EyeOff,
  Languages,
  Flame,
  FlaskConical,
  House,
  Palette,
  PanelBottom,
  Plug,
  Power,
  PawPrint,
  ShoppingBag,
  Sprout,
  Timer,
} from "lucide-react";
import { CloudyPet, PetEngine, type PetKind } from "@cloudy/pet-rig";
import { PET_LABEL, useSettings } from "../lib/settings";
import { AgentsView, Switch } from "../components/AgentsView";
import { useGame, type GameState } from "../lib/game";
import { AUTO_THEME, themeMeta, useTheme, useAutoPair, type ThemeChoice, type ThemeId } from "../lib/theme";
import { isTauri } from "../lib/agents";
import { ThemeGrid } from "../components/ThemePicker";
import { ClassicPicker } from "../components/ClassicPicker";
import { UpdateBanner } from "../components/UpdateBanner";
import { RemindersView } from "../components/RemindersView";
import { isHeldOpen } from "../lib/menuHold";
import { LANGS, useT, type StringKey } from "../lib/i18n";
import { DOCK_THEMES, MATTE_COUNT } from "../dock/themes";

type View = "home" | "theme" | "reminders" | "agents" | "pet" | "lang" | "dock";

const VIEW_TITLE: Record<Exclude<View, "home">, StringKey> = {
  theme: "menu.theme",
  reminders: "menu.reminders",
  agents: "menu.agents",
  pet: "menu.pet",
  lang: "lang.label",
  dock: "menu.dock",
};

/** Static idle pose for the avatar tile. */
const AVATAR_POSE = new PetEngine().tick(0);

export function MenuWindow() {
  const [theme, setTheme, resolved] = useTheme();
  useAcrylic(resolved);
  const game = useGame();
  const [view, setView] = useState<View>("home");
  const t = useT();

  // Close when the user clicks anywhere else.
  useEffect(() => {
    const un = getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (!focused && !isHeldOpen()) {
        void getCurrentWindow().hide();
        setView("home");
      }
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void getCurrentWindow().hide();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      void un.then((f) => f());
    };
  }, []);

  return (
    <div className="menu-frame h-full w-full p-2">
      <div className="theme-panel flex h-full flex-col overflow-hidden rounded-[18px] text-ink">
        <Header game={game} />
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <AnimatePresence initial={false} mode="popLayout">
            <motion.div
              key={view}
              className="absolute inset-0 overflow-y-auto px-2 pb-2"
              initial={{ opacity: 0, x: view === "home" ? -24 : 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: view === "home" ? 24 : -24, transition: { duration: 0.12 } }}
              transition={{ type: "spring", stiffness: 520, damping: 42 }}
            >
              {view !== "home" && (
                <button
                  type="button"
                  onClick={() => setView("home")}
                  className="mb-1 flex h-9 w-full items-center gap-1.5 rounded-[10px] px-2 text-[0.88rem] font-bold hover:bg-surface-2"
                >
                  <ChevronLeft size={17} aria-hidden />
                  {t(VIEW_TITLE[view])}
                </button>
              )}
              {view === "home" && <Home game={game} go={setView} />}
              {view === "theme" && <ThemeView value={theme} onChange={setTheme} />}
              {view === "reminders" && <RemindersView />}
              {view === "agents" && <AgentsView />}
              {view === "pet" && <PetView />}
              {view === "lang" && <LangView />}
              {view === "dock" && <DockView />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function Header({ game }: { game: GameState | null }) {
  const [settings] = useSettings();
  const t = useT();
  const pct = game && game.xpForLevel > 0 ? (game.xpIntoLevel / game.xpForLevel) * 100 : 100;
  return (
    <div className="border-b border-line px-4 pb-3 pt-3.5">
      <div className="flex items-center gap-3">
        <div className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-[12px] bg-accent-soft">
          <CloudyPet pose={AVATAR_POSE} size={38} portrait kind={settings["pet.main"]} classic={settings["pet.classic"]} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[1rem] font-extrabold leading-tight">{settings["pet.name"] || "Cloudy"}</p>
          <p className="text-[0.78rem] text-muted">{game ? t("level", { n: game.level }) : t("loading")}</p>
        </div>
        <span className="flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1 text-[0.8rem] font-bold tabular-nums">
          <Coins size={14} className="text-[#d99a00]" aria-hidden />
          {game?.coins.toLocaleString() ?? "—"}
        </span>
      </div>
      {game && game.streakDays > 0 && (
        <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[0.72rem] font-semibold">
          <Flame size={12} className="text-[#e8590c]" aria-hidden />
          {t("streak", { n: game.streakDays })}{game.streakBonusPct > 0 && ` +${game.streakBonusPct}%`}
        </p>
      )}
      <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label={t("level.progress")} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <motion.div className="bg-accent-grad h-full rounded-full" initial={false} animate={{ width: `${pct}%` }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
      </div>
      {game && (
        <div className="mt-1 flex justify-between text-[0.7rem] text-muted tabular-nums">
          <span>
            {t("xp.progress", { a: game.xpIntoLevel, b: game.xpForLevel || t("xp.max") })}
          </span>
          {game.xpForLevel > 0 && (
            <span>
              {t("xp.toNext", { n: game.xpForLevel - game.xpIntoLevel, level: game.level + 1 })}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function Home({ game, go }: { game: GameState | null; go: (v: View) => void }) {
  const [claiming, setClaiming] = useState<string | null>(null);
  const t = useT();
  const claim = (id: string) => {
    setClaiming(id);
    invoke("game_claim", { questId: id })
      .catch(() => undefined)
      .finally(() => setClaiming(null));
  };
  return (
    <>
      <UpdateBanner />
      {game && (
        <section className="px-2 pb-1 pt-2.5" aria-labelledby="tasks-h">
          <h2 id="tasks-h" className="mb-1.5 text-[0.76rem] font-bold text-muted">{t("tasks.today")}</h2>
          <ul className="flex flex-col gap-1.5">
            {game.quests.map((q) => {
              const done = q.progress >= q.goal;
              return (
                <li key={q.id} className="rounded-[10px] bg-surface-2 px-2.5 py-2">
                  <div className="flex items-center gap-2 text-[0.8rem]">
                    <span className={`min-w-0 flex-1 truncate ${q.claimed ? "text-muted line-through" : "font-semibold"}`}>{q.label}</span>
                    {done && !q.claimed ? (
                      <button
                        type="button"
                        disabled={claiming === q.id}
                        onClick={() => claim(q.id)}
                        className="bg-accent-grad h-6 rounded-full px-2.5 text-[0.7rem] font-bold text-on-accent transition-transform active:scale-95 disabled:opacity-60"
                      >
                        {claiming === q.id ? "…" : t("tasks.claim")}
                      </button>
                    ) : (
                      <span className="text-[0.72rem] tabular-nums text-muted">
                        {q.claimed ? <Check size={14} className="text-accent" aria-label={t("tasks.claimed")} /> : `${q.progress}/${q.goal}`}
                      </span>
                    )}
                  </div>
                  {!q.claimed && (
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface">
                      <div className="bg-accent-grad h-full rounded-full transition-[width] duration-500" style={{ width: `${(q.progress / q.goal) * 100}%` }} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="px-1 pt-2.5" aria-labelledby="open-h">
        <h2 id="open-h" className="mb-1.5 px-1 text-[0.76rem] font-bold text-muted">{t("menu.open")}</h2>
        <div className="grid grid-cols-4 gap-1.5">
          <OpenTile icon={<House size={19} />} label={t("menu.home")} onClick={() => openSection(null)} />
          <OpenTile icon={<ShoppingBag size={19} />} label={t("menu.openStore")} onClick={() => openSection("store")} />
          <OpenTile icon={<Sprout size={19} />} label={t("menu.farm")} onClick={() => openSection("farm")} />
          <OpenTile icon={<FlaskConical size={19} />} label={t("menu.lab")} onClick={() => openSection("lab")} />
        </div>
      </section>
      <ul className="mt-1.5">
        <MenuItem icon={<Timer size={17} />} label={t("menu.focus")} onClick={() => void invoke("focus_command", { command: { type: "start" } })} />
        <MenuItem icon={<PawPrint size={17} />} label={t("menu.pet")} chevron onClick={() => go("pet")} />
        <MenuItem icon={<Plug size={17} />} label={t("menu.agents")} chevron onClick={() => go("agents")} />
        <MenuItem icon={<Bell size={17} />} label={t("menu.reminders")} chevron onClick={() => go("reminders")} />
        <MenuItem icon={<PanelBottom size={17} />} label={t("menu.dock")} chevron onClick={() => go("dock")} />
        <MenuItem icon={<Palette size={17} />} label={t("menu.theme")} chevron onClick={() => go("theme")} />
        <MenuItem icon={<Languages size={17} />} label={t("lang.label")} chevron onClick={() => go("lang")} />
        <MenuItem icon={<EyeOff size={17} />} label={t("menu.hidePet")} onClick={() => void invoke("pet_hide").catch(() => undefined)} />
        <MenuItem icon={<Power size={17} />} label={t("menu.quit")} onClick={() => void invoke("app_quit").catch(() => undefined)} />
      </ul>
    </>
  );
}

/** Open Cloudy Home, optionally on one page, and tuck the menu away. */
function openSection(section: "store" | "farm" | "lab" | null) {
  void getCurrentWindow().hide();
  void invoke("home_open", { section }).catch(() => undefined);
}

function OpenTile({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-[62px] min-w-0 flex-col items-center justify-center gap-1 rounded-[12px] bg-surface-2 px-1 text-[0.72rem] font-bold transition-[background-color,transform] hover:bg-accent-soft active:scale-[0.96]"
    >
      <span className="text-accent" aria-hidden>
        {icon}
      </span>
      <span className="w-full truncate text-center">{label}</span>
    </button>
  );
}

function MenuItem({ icon, label, onClick, chevron }: { icon: ReactNode; label: string; onClick: () => void; chevron?: boolean }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex h-10 w-full items-center gap-3 rounded-[10px] px-2.5 text-[0.88rem] font-semibold transition-[background-color,transform] hover:bg-surface-2 active:scale-[0.985]"
      >
        <span className="text-muted" aria-hidden>
          {icon}
        </span>
        {label}
        {chevron && <ChevronRight size={16} className="ms-auto text-muted" aria-hidden />}
      </button>
    </li>
  );
}

// ------------------------------------------------------------------ theme

/**
 * Glass themes ask the core for real Windows Acrylic behind this window.
 * `data-acrylic="on"` is only set once the core confirms the effect took, so
 * older Windows (or the browser preview) keep the painted aurora instead.
 */
function useAcrylic(resolved: ThemeId) {
  useEffect(() => {
    const meta = themeMeta(resolved);
    const root = document.documentElement;
    if (!isTauri()) {
      delete root.dataset.acrylic;
      return;
    }
    let live = true;
    invoke<boolean>("menu_set_glass", { on: !!meta.glass, dark: meta.mode === "dark" })
      .then((ok) => {
        if (!live) return;
        if (ok && meta.glass) root.dataset.acrylic = "on";
        else delete root.dataset.acrylic;
      })
      .catch(() => {
        if (live) delete root.dataset.acrylic;
      });
    return () => {
      live = false;
    };
  }, [resolved]);
}

function ThemeView({ value, onChange }: { value: ThemeChoice; onChange: (t: ThemeChoice) => void }) {
  const [pair] = useAutoPair();
  return (
    <div className="flex flex-col gap-2 px-1 pb-1">
      <ThemeGrid value={value} onChange={onChange} columns={2} compact previewHeight={58} />
      {value === "auto" && (
        <div className="flex items-center gap-2 rounded-[12px] bg-surface-2 px-3 py-2 text-[0.74rem] leading-snug">
          <span className="min-w-0 flex-1 text-muted">
            {AUTO_THEME.label}: {themeMeta(pair.light).label} by day, {themeMeta(pair.dark).label} by night.
          </span>
          <button
            type="button"
            onClick={() => void invoke("home_open", { section: "appearance" })}
            className="shrink-0 rounded-full px-2 py-1 font-bold text-accent hover:bg-surface"
          >
            Change
          </button>
        </div>
      )}
    </div>
  );
}


// ------------------------------------------------------------------- dock

function DockView() {
  const [settings, set] = useSettings();
  const t = useT();
  const on = settings["dock.enabled"] === "1";
  return (
    <div className="flex flex-col gap-1.5 px-1">
      <div className="rounded-[12px] bg-surface-2 px-3 py-2.5">
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-[0.86rem] font-semibold">{t("dock.use")}</p>
          <Switch on={on} label={t("dock.use")} onChange={(v) => set("dock.enabled", v ? "1" : "0")} />
        </div>
        <p className="mt-1 text-[0.72rem] leading-snug text-muted">
          {t("dock.useNote", { keys: "Ctrl + Alt + Shift + R" })}
        </p>
      </div>

      <p className="px-2 pt-1.5 text-[0.76rem] font-bold text-muted">{t("dock.themeCount", { n: MATTE_COUNT })}</p>
      <ul role="radiogroup" aria-label={t("dock.themeCount", { n: MATTE_COUNT })} className="grid grid-cols-2 gap-1.5">
        {DOCK_THEMES.map((t) => {
          const active = (settings["dock.theme"] || "oat") === t.id;
          return (
            <li key={t.id}>
              <button
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => set("dock.theme", t.id)}
                className={`flex w-full flex-col gap-1.5 rounded-[12px] p-2 text-start transition-[background-color,transform] active:scale-[0.98] ${active ? "bg-accent-soft" : "hover:bg-surface-2"}`}
              >
                <DockPreview fill={t.fill} well={t.well} text={t.text} glass={t.id === "glass"} />
                <span className="flex items-center gap-1 text-[0.76rem] font-semibold">
                  {t.label}
                  {active && <Check size={13} className="ms-auto text-accent" aria-hidden />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="mt-1 flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-[0.86rem] font-semibold">{t("dock.bulge")}</p>
          <p className="text-[0.72rem] leading-snug text-muted">{t("dock.bulgeNote")}</p>
        </div>
        <Switch on={settings["dock.bulge"] !== "0"} label={t("dock.bulge")} onChange={(v) => set("dock.bulge", v ? "1" : "0")} />
      </div>
      <div className="flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2.5">
        <p className="min-w-0 flex-1 text-[0.86rem] font-semibold">{t("dock.showOn")}</p>
        <div className="flex rounded-full bg-surface p-0.5 text-[0.74rem] font-bold" role="radiogroup" aria-label={t("dock.showOn")}>
          {(["all", "primary"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={(settings["dock.monitors"] || "all") === m}
              onClick={() => set("dock.monitors", m)}
              className={`h-7 rounded-full px-2.5 transition-colors ${(settings["dock.monitors"] || "all") === m ? "bg-accent text-on-accent" : "text-muted"}`}
            >
              {m === "all" ? t("dock.allScreens") : t("dock.mainScreen")}
            </button>
          ))}
        </div>
      </div>
      <DockSwitch label={t("dock.autohide")} note={t("dock.autohideNote")} on={settings["dock.autohide"] === "1"} onChange={(v) => set("dock.autohide", v ? "1" : "0")} />
      <DockSwitch label={t("dock.winkey")} note={t("dock.winkeyNote")} on={settings["dock.winkey"] !== "0"} onChange={(v) => set("dock.winkey", v ? "1" : "0")} />
      <DockSwitch label={t("dock.genie")} note={t("dock.genieNote")} on={settings["dock.genie"] !== "0"} onChange={(v) => set("dock.genie", v ? "1" : "0")} />
      <p className="px-2 pb-1 pt-0.5 text-[0.72rem] leading-snug text-muted">{t("dock.tip")}</p>
    </div>
  );
}

function DockSwitch({ label, note, on, onChange }: { label: string; note: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-[0.86rem] font-semibold">{label}</p>
        <p className="text-[0.72rem] leading-snug text-muted">{note}</p>
      </div>
      <Switch on={on} label={label} onChange={onChange} />
    </div>
  );
}

/** Tiny dock for the theme picker. */
export function DockPreview({ fill, well, text, glass }: { fill: string; well: string; text: string; glass: boolean }) {
  return (
    <span
      aria-hidden
      className="relative flex h-9 items-end justify-center overflow-hidden rounded-[9px] pb-1.5"
      style={{ background: "linear-gradient(160deg, #cfc4b2, #8e8170 60%, #5d5246)" }}
    >
      <span
        className="flex h-[18px] items-center gap-[3px] rounded-full px-[5px]"
        style={{
          background: glass ? "linear-gradient(180deg, rgb(255 255 255 / 0.55), rgb(255 255 255 / 0.22))" : fill,
          boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.45), 0 2px 6px -2px rgb(0 0 0 / 0.4)",
        }}
      >
        <span className="h-[10px] w-[14px] rounded-full" style={{ background: glass ? "rgb(255 255 255 / 0.35)" : well }} />
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="h-[9px] w-[9px] rounded-[3px]" style={{ background: text, opacity: 0.55 + i * 0.1 }} />
        ))}
        <span className="h-[10px] w-[22px] rounded-full" style={{ background: glass ? "rgb(255 255 255 / 0.35)" : well }} />
      </span>
    </span>
  );
}

// -------------------------------------------------------------------- pet

const KINDS: PetKind[] = ["cloudy", "puff", "nova", "mochi"];

function PetView() {
  const [settings, set] = useSettings();
  const t = useT();
  return (
    <div className="flex flex-col gap-1.5 px-1">
      <ul role="radiogroup" aria-label={t("pet.main")} className="flex flex-col gap-1">
        {KINDS.map((k) => (
          <li key={k}>
            <button
              type="button"
              role="radio"
              aria-checked={settings["pet.main"] === k}
              onClick={() => {
                set("pet.main", k);
                set("pet.name", PET_LABEL[k].name);
              }}
              className={`flex h-12 w-full items-center gap-3 rounded-[10px] px-2.5 text-start transition-colors ${
                settings["pet.main"] === k ? "bg-accent-soft" : "hover:bg-surface-2"
              }`}
            >
              <CloudyPet pose={AVATAR_POSE} size={30} portrait kind={k} classic={settings["pet.classic"]} />
              <span className="min-w-0 flex-1">
                <span className="block text-[0.88rem] font-bold">{PET_LABEL[k].name}</span>
                <span className="block truncate text-[0.72rem] text-muted">{t(`blurb.${k}`)}</span>
              </span>
              {settings["pet.main"] === k && <Check size={15} className="text-accent" aria-hidden />}
            </button>
          </li>
        ))}
      </ul>
      <div className="px-1 pt-0.5">
        <p className="mb-1 px-1 text-[0.72rem] font-bold text-muted">{t("pet.classic")}</p>
        <ClassicPicker size={30} />
      </div>
      <div className="mt-1 flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-[0.86rem] font-semibold">{t("pet.typeAlong")}</p>
          <p className="text-[0.72rem] leading-snug text-muted">{t("pet.typeAlongNote")}</p>
        </div>
        <Switch
          on={settings["activity.enabled"] === "1"}
          label={t("pet.typeAlong")}
          onChange={(on) => set("activity.enabled", on ? "1" : "0")}
        />
      </div>
      <div className="flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2.5">
        <p className="min-w-0 flex-1 text-[0.86rem] font-semibold">{t("pet.autostart")}</p>
        <Switch on={settings.autostart === "1"} label={t("pet.autostart")} onChange={(on) => set("autostart", on ? "1" : "0")} />
      </div>
      <div className="rounded-[12px] bg-surface-2 px-3 py-2.5">
        <p className="text-[0.86rem] font-semibold">{t("perf.label")}</p>
        <div role="radiogroup" aria-label={t("perf.label")} className="mt-1.5 grid grid-cols-3 gap-1 rounded-[10px] bg-surface p-0.5">
          {(["auto", "smooth", "saver"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={(settings["perf.mode"] || "auto") === m}
              onClick={() => set("perf.mode", m)}
              className={`h-7 rounded-[8px] text-[0.72rem] font-bold transition-colors ${
                (settings["perf.mode"] || "auto") === m ? "bg-accent text-on-accent" : "text-muted hover:text-ink"
              }`}
            >
              {t(`perf.${m}`)}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-[0.7rem] leading-snug text-muted">{t("perf.note")}</p>
      </div>
    </div>
  );
}

// --------------------------------------------------------------- language

function LangView() {
  const [settings, set] = useSettings();
  const t = useT();
  const current = settings.lang || "auto";
  return (
    <ul role="radiogroup" aria-label={t("lang.label")} className="flex flex-col gap-1 px-1">
      {LANGS.map((l) => (
        <li key={l.id}>
          <button
            type="button"
            role="radio"
            aria-checked={current === l.id}
            onClick={() => set("lang", l.id)}
            className={`flex h-10 w-full items-center gap-3 rounded-[10px] px-2.5 text-[0.88rem] transition-colors ${
              current === l.id ? "bg-accent-soft font-bold" : "hover:bg-surface-2"
            }`}
          >
            {l.id === "auto" ? t("lang.auto") : l.label}
            {current === l.id && <Check size={15} className="ms-auto text-accent" aria-hidden />}
          </button>
        </li>
      ))}
    </ul>
  );
}
