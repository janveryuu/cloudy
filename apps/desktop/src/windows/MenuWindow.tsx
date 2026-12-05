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
  Languages,
  DatabaseBackup,
  Flame,
  FlaskConical,
  LifeBuoy,
  Minus,
  Palette,
  Plug,
  Plus,
  Power,
  PawPrint,
  ShoppingBag,
  Sprout,
  Timer,
} from "lucide-react";
import { CloudyPet, PetEngine, type PetKind } from "@cloudy/pet-rig";
import { PET_LABEL, useSettings } from "../lib/settings";
import { isTauri } from "../lib/agents";
import { AgentsView, Switch } from "../components/AgentsView";
import { useGame, type GameState } from "../lib/game";
import { THEMES, useTheme } from "../lib/theme";
import { DataView } from "../components/DataView";
import { HelpView } from "../components/HelpView";
import { ClassicPicker } from "../components/ClassicPicker";
import { UpdateBanner } from "../components/UpdateBanner";
import { listen } from "@tauri-apps/api/event";
import { isHeldOpen } from "../lib/menuHold";
import { LANGS, useT, type StringKey } from "../lib/i18n";

type View = "home" | "theme" | "reminders" | "agents" | "pet" | "data" | "help" | "lang";

const VIEW_TITLE: Record<Exclude<View, "home">, StringKey> = {
  theme: "menu.theme",
  reminders: "menu.reminders",
  agents: "menu.agents",
  pet: "menu.pet",
  data: "menu.data",
  help: "menu.help",
  lang: "lang.label",
};

/** Static idle pose for the avatar tile. */
const AVATAR_POSE = new PetEngine().tick(0);

export function MenuWindow() {
  const [theme, setTheme] = useTheme();
  const game = useGame();
  const [view, setView] = useState<View>("home");
  const t = useT();

  // The core can open a page directly (e.g. Help after a crash).
  useEffect(() => {
    const un = listen<View>("menu://go", ({ payload }) => setView(payload));
    void invoke<View | null>("menu_take_view")
      .then((v) => v && setView(v))
      .catch(() => undefined);
    return () => {
      void un.then((f) => f());
    };
  }, []);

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
    <div className="h-full w-full p-2">
      <div className="flex h-full flex-col overflow-hidden rounded-[18px] border border-line bg-surface text-ink shadow-[var(--shadow)] [backdrop-filter:blur(var(--glass-blur,0px))]">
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
              {view === "theme" && (
                <ul role="radiogroup" aria-label="Menu theme">
                  {THEMES.map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={t.id === theme}
                        onClick={() => setTheme(t.id)}
                        className={`flex h-10 w-full items-center gap-3 rounded-[10px] px-2.5 text-[0.88rem] transition-colors ${
                          t.id === theme ? "bg-accent-soft font-bold" : "hover:bg-surface-2"
                        }`}
                      >
                        <span className="grid h-6 w-6 place-items-center rounded-[7px] border border-line" style={{ background: t.swatch[0] }}>
                          <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.swatch[1] }} />
                        </span>
                        {t.label}
                        {t.id === theme && <Check size={15} className="ml-auto text-accent" aria-hidden />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {view === "reminders" && <RemindersView />}
              {view === "agents" && <AgentsView />}
              {view === "pet" && <PetView />}
              {view === "data" && <DataView />}
              {view === "help" && <HelpView go={setView} />}
              {view === "lang" && <LangView />}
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
        <motion.div className="h-full rounded-full bg-accent" initial={false} animate={{ width: `${pct}%` }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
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
                        className="h-6 rounded-full bg-accent px-2.5 text-[0.7rem] font-bold text-on-accent transition-transform active:scale-95 disabled:opacity-60"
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
                      <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${(q.progress / q.goal) * 100}%` }} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <ul className="mt-1.5">
        <MenuItem icon={<ShoppingBag size={17} />} label={t("menu.store")} onClick={() => void invoke("open_window", { label: "store" })} />
        <MenuItem icon={<Sprout size={17} />} label={t("menu.farm")} onClick={() => void invoke("open_window", { label: "farm" })} />
        <MenuItem icon={<Timer size={17} />} label={t("menu.focus")} onClick={() => void invoke("focus_command", { command: { type: "start" } })} />
        <MenuItem icon={<PawPrint size={17} />} label={t("menu.pet")} chevron onClick={() => go("pet")} />
        <MenuItem icon={<Plug size={17} />} label={t("menu.agents")} chevron onClick={() => go("agents")} />
        <MenuItem icon={<Bell size={17} />} label={t("menu.reminders")} chevron onClick={() => go("reminders")} />
        <MenuItem icon={<Palette size={17} />} label={t("menu.theme")} chevron onClick={() => go("theme")} />
        <MenuItem icon={<DatabaseBackup size={17} />} label={t("menu.data")} chevron onClick={() => go("data")} />
        <MenuItem icon={<LifeBuoy size={17} />} label={t("menu.help")} chevron onClick={() => go("help")} />
        <MenuItem icon={<Languages size={17} />} label={t("lang.label")} chevron onClick={() => go("lang")} />
        <MenuItem icon={<FlaskConical size={17} />} label={t("menu.lab")} onClick={() => void invoke("open_window", { label: "lab" })} />
        <MenuItem icon={<Power size={17} />} label={t("menu.quit")} onClick={() => void invoke("app_quit")} />
      </ul>
    </>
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
        {chevron && <ChevronRight size={16} className="ml-auto text-muted" aria-hidden />}
      </button>
    </li>
  );
}

// -------------------------------------------------------------- reminders

interface ReminderView {
  kind: "water" | "stretch" | "eyes" | "posture";
  enabled: boolean;
  intervalMin: number;
  nextAt: number;
}

const REMINDER_LABEL: Record<ReminderView["kind"], StringKey> = {
  water: "reminder.water",
  stretch: "reminder.stretch",
  eyes: "reminder.eyes",
  posture: "reminder.posture",
};

function RemindersView() {
  const [rows, setRows] = useState<ReminderView[]>([]);
  const t = useT();
  useEffect(() => {
    if (!isTauri()) return;
    void invoke<ReminderView[]>("reminders_get").then(setRows);
  }, []);
  const set = (r: ReminderView, patch: Partial<ReminderView>) => {
    const next = { ...r, ...patch };
    setRows((all) => all.map((x) => (x.kind === r.kind ? next : x)));
    void invoke<ReminderView[]>("reminders_set", { kind: r.kind, enabled: next.enabled, intervalMin: next.intervalMin }).then(setRows);
  };
  return (
    <ul className="flex flex-col gap-1.5 px-1">
      {rows.map((r) => (
        <li key={r.kind} className="rounded-[12px] bg-surface-2 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.86rem] font-semibold">{t(REMINDER_LABEL[r.kind])}</span>
            <Switch on={r.enabled} label={t(REMINDER_LABEL[r.kind])} onChange={(on) => set(r, { enabled: on })} />
          </div>
          <div className={`mt-1.5 flex items-center gap-2 text-[0.78rem] text-muted ${r.enabled ? "" : "opacity-50"}`}>
            {t("reminder.every")}
            <button type="button" aria-label={t("reminder.less")} disabled={!r.enabled} onClick={() => set(r, { intervalMin: Math.max(5, r.intervalMin - 5) })} className="grid h-6 w-6 place-items-center rounded-full hover:bg-surface">
              <Minus size={13} aria-hidden />
            </button>
            <span className="w-14 text-center font-bold tabular-nums text-ink">{t("reminder.minutes", { n: r.intervalMin })}</span>
            <button type="button" aria-label={t("reminder.more")} disabled={!r.enabled} onClick={() => set(r, { intervalMin: Math.min(240, r.intervalMin + 5) })} className="grid h-6 w-6 place-items-center rounded-full hover:bg-surface">
              <Plus size={13} aria-hidden />
            </button>
          </div>
        </li>
      ))}
      <p className="px-2 pt-1 text-[0.72rem] leading-snug text-muted">{t("reminder.note")}</p>
    </ul>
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
              className={`flex h-12 w-full items-center gap-3 rounded-[10px] px-2.5 text-left transition-colors ${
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
            {current === l.id && <Check size={15} className="ml-auto text-accent" aria-hidden />}
          </button>
        </li>
      ))}
    </ul>
  );
}
