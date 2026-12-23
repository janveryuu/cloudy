import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ChevronDown, ChevronRight } from "lucide-react";
import { CATALOG } from "@cloudy/pet-rig";
import { Glyph, IconTile, type GlyphName } from "../components/icons/Glyph";
import { UpdateBanner } from "../components/UpdateBanner";
import { useFarm } from "../farm/useFarm";
import { useAgentSnapshot } from "../lib/agents";
import { formatClock, useFocus, useRemaining } from "../lib/focus";
import type { GameState } from "../lib/game";
import { LANGS, useT } from "../lib/i18n";
import { petName, useSettings } from "../lib/settings";
import { useShop } from "../lib/shop";

export type MenuView = "theme" | "reminders" | "agents" | "pet" | "lang" | "dock";

const IDLE = new Set(["idle", "done", "error"]);

/** The menu's first page: quick toggles, places, today's tasks, settings. */
export function MenuHome({ game, go }: { game: GameState | null; go: (v: MenuView) => void }) {
  const t = useT();
  const [settings, set] = useSettings();
  const [focus, sendFocus] = useFocus();
  const left = useRemaining(focus);
  const { load } = useFarm();
  const shop = useShop();
  const snap = useAgentSnapshot();

  const dnd = settings["dock.dnd"] === "1";
  const now = load.status === "ready" ? load.farm.now : 0;
  const ripe = load.status === "ready" ? load.farm.plots.filter((p) => p.cropId && p.readyAt !== null && p.readyAt <= now).length : 0;
  const buyable = useMemo(
    () => (game ? CATALOG.items.filter((i) => !i.reward && i.price <= game.coins && i.minLevel <= game.level && !shop.owned.includes(i.id)).length : 0),
    [game, shop.owned],
  );
  const working = snap.sessions.filter((s) => !IDLE.has(s.status)).length;
  const remindersOn = useRemindersOn();
  const lang = LANGS.find((l) => l.id === (settings.lang || "auto"));

  return (
    <div className="flex flex-col gap-2 pt-2">
      <UpdateBanner />

      <div className="grid grid-cols-4 gap-1">
        <Quick icon="focus" label={focus.running ? formatClock(left) : t("menu.focusShort")} on={focus.running} onClick={() => sendFocus({ type: focus.running ? "pause" : "start" })} />
        <Quick icon="dnd" label={t("menu.dnd")} on={dnd} onClick={() => set("dock.dnd", dnd ? "0" : "1")} />
        <Quick icon="theme" label={t("menu.theme")} onClick={() => go("theme")} />
        <Quick icon="hide" label={t("menu.hidePet")} onClick={() => void invoke("pet_hide").catch(() => undefined)} />
      </div>

      <div className="grid grid-cols-4 gap-1.5 px-1">
        <Place icon="home" label={t("menu.home")} onClick={() => openSection(null)} />
        <Place icon="store" label={t("menu.openStore")} hint={buyable ? t("menu.canBuy", { n: buyable }) : undefined} onClick={() => openSection("store")} />
        <Place icon="farm" label={t("menu.farm")} hint={ripe ? t("menu.ready", { n: ripe }) : undefined} onClick={() => openSection("farm")} />
        <Place icon="lab" label={t("menu.lab")} onClick={() => openSection("lab")} />
      </div>

      {game && game.quests.length > 0 && <Tasks game={game} />}

      <ul className="overflow-hidden rounded-[14px] bg-surface-2">
        <Row icon="pet" label={t("menu.pet")} value={petName(settings)} onClick={() => go("pet")} />
        <Row icon="agents" label={t("menu.agents")} value={working ? t("menu.working", { n: working }) : undefined} onClick={() => go("agents")} />
        <Row icon="bell" label={t("menu.reminders")} value={remindersOn ? t("menu.on") : t("menu.off")} onClick={() => go("reminders")} />
        <Row icon="dock" label={t("menu.dock")} value={settings["dock.enabled"] === "1" ? t("menu.on") : t("menu.off")} onClick={() => go("dock")} />
        <Row icon="language" label={t("lang.label")} value={!lang || lang.id === "auto" ? t("lang.auto") : lang.label} onClick={() => go("lang")} />
      </ul>

      <button
        type="button"
        onClick={() => void invoke("app_quit").catch(() => undefined)}
        className="mx-auto flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[0.78rem] font-bold text-muted transition-[background-color,color,transform] hover:bg-surface-2 hover:text-ink active:scale-95"
      >
        <Glyph name="power" size={15} />
        {t("menu.quit")}
      </button>
    </div>
  );
}

/** Whether any reminder is on; read again each time the menu opens. */
function useRemindersOn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () =>
      void invoke<{ enabled: boolean }[]>("reminders_get")
        .then((rows) => setOn(rows.some((r) => r.enabled)))
        .catch(() => undefined);
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, []);
  return on;
}

/** Open Cloudy Home, optionally on one page, and tuck the menu away. */
function openSection(section: "store" | "farm" | "lab" | null) {
  void getCurrentWindow().hide();
  void invoke("home_open", { section }).catch(() => undefined);
}

/** Round button in the top row; lit while its thing is on. */
function Quick({ icon, label, on, onClick }: { icon: GlyphName; label: string; on?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className="group flex min-w-0 flex-col items-center gap-1 rounded-[14px] py-1 outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]">
      <span
        className={`grid h-10 w-10 place-items-center rounded-full transition-[background-color,color,transform] duration-200 group-hover:scale-105 group-active:scale-90 ${
          on ? "bg-accent-grad text-on-accent" : "bg-surface-2 text-ink"
        }`}
      >
        <Glyph name={icon} size={21} />
      </span>
      <span className="line-clamp-2 w-full text-center text-[0.68rem] font-semibold leading-[1.15] tabular-nums">{label}</span>
    </button>
  );
}

function Place({ icon, label, hint, onClick }: { icon: GlyphName; label: string; hint?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex h-[82px] min-w-0 flex-col items-center justify-center rounded-[16px] bg-surface-2 px-1 outline-none transition-[background-color,transform] hover:bg-accent-soft active:scale-95 focus-visible:shadow-[0_0_0_2px_var(--ring)]"
    >
      <span className="transition-transform duration-200 ease-out group-hover:-translate-y-0.5 group-hover:scale-105">
        <IconTile name={icon} size={36} />
      </span>
      <span className={`mt-1 w-full text-center text-[0.72rem] font-bold leading-tight ${hint ? "truncate" : "line-clamp-2"}`}>{label}</span>
      {hint && <span className="w-full truncate text-center text-[0.63rem] font-bold leading-tight text-accent">{hint}</span>}
    </button>
  );
}

function Row({ icon, label, value, onClick }: { icon: GlyphName; label: string; value?: string; onClick: () => void }) {
  return (
    <li className="[&+&]:border-t [&+&]:border-line">
      <button
        type="button"
        onClick={onClick}
        className="flex h-[38px] w-full items-center gap-2.5 px-2.5 text-start text-[0.84rem] font-semibold outline-none transition-colors hover:bg-accent-soft focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
      >
        <IconTile name={icon} size={24} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {value && <span className="max-w-[108px] truncate text-[0.76rem] text-muted">{value}</span>}
        <ChevronRight size={14} strokeWidth={2.6} className="shrink-0 text-muted rtl:-scale-x-100" aria-hidden />
      </button>
    </li>
  );
}

/** Today's tasks as one line; opens in place, and by itself when one can be claimed. */
function Tasks({ game }: { game: GameState }) {
  const t = useT();
  const [claiming, setClaiming] = useState<string | null>(null);
  const claimable = game.quests.some((q) => q.progress >= q.goal && !q.claimed);
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? claimable;
  const finished = game.quests.filter((q) => q.progress >= q.goal).length;

  const claim = (id: string) => {
    if (claiming) return;
    setClaiming(id);
    invoke("game_claim", { questId: id })
      .catch(() => undefined)
      .finally(() => setClaiming(null));
  };

  return (
    <section className="rounded-[14px] bg-surface-2">
      <button type="button" aria-expanded={open} onClick={() => setToggled(!open)} className="flex h-[38px] w-full items-center gap-2.5 rounded-[14px] px-2.5 text-start text-[0.84rem] font-semibold outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]">
        <IconTile name="check" size={24} />
        <span className="min-w-0 flex-1 truncate">{t("tasks.today")}</span>
        <span className="flex gap-1" aria-hidden>
          {game.quests.map((q) => (
            <span key={q.id} className="h-1.5 w-5 overflow-hidden rounded-full bg-surface">
              <span className="bg-accent-grad block h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.min(100, (q.progress / q.goal) * 100)}%` }} />
            </span>
          ))}
        </span>
        <span className="text-[0.76rem] tabular-nums text-muted">{finished}/{game.quests.length}</span>
        <ChevronDown size={14} strokeWidth={2.6} className={`shrink-0 text-muted transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ul key="list" className="overflow-hidden px-2.5" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: "spring", stiffness: 420, damping: 38 }}>
            {game.quests.map((q) => {
              const done = q.progress >= q.goal;
              return (
                <li key={q.id} className="flex h-8 items-center gap-2 text-[0.78rem] last:mb-1.5">
                  <span className={`min-w-0 flex-1 truncate ${q.claimed ? "text-muted line-through" : "font-semibold"}`}>{q.label}</span>
                  <TaskEnd>
                    {q.claimed ? (
                      <span className="text-accent" role="img" aria-label={t("tasks.claimed")}><Glyph name="check" size={15} /></span>
                    ) : done ? (
                      <button type="button" disabled={claiming !== null} onClick={() => claim(q.id)} className="bg-accent-grad h-6 rounded-full px-2.5 text-[0.7rem] font-bold text-on-accent transition-transform active:scale-95 disabled:opacity-60">
                        {t("tasks.claim")}
                      </button>
                    ) : (
                      <span className="tabular-nums text-muted">{q.progress}/{q.goal}</span>
                    )}
                  </TaskEnd>
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </section>
  );
}

const TaskEnd = ({ children }: { children: ReactNode }) => <span className="shrink-0">{children}</span>;
