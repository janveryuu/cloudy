import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  Coins,
  Flame,
  FlaskConical,
  Minus,
  Palette,
  Plug,
  Plus,
  Power,
  ShieldCheck,
  ShoppingBag,
  Timer,
} from "lucide-react";
import { CloudyPet, PetEngine } from "@cloudy/pet-rig";
import { AGENT_LABEL, isTauri, type AgentId, type HookStatus } from "../lib/agents";
import { useGame, type GameState } from "../lib/game";
import { THEMES, useTheme } from "../lib/theme";

type View = "home" | "theme" | "reminders" | "agents";

const VIEW_TITLE: Record<Exclude<View, "home">, string> = {
  theme: "Menu theme",
  reminders: "Reminders",
  agents: "Connect agents",
};

/** Static idle pose for the avatar tile. */
const AVATAR_POSE = new PetEngine().tick(0);

export function MenuWindow() {
  const [theme, setTheme] = useTheme();
  const game = useGame();
  const [view, setView] = useState<View>("home");

  // Close when the user clicks anywhere else.
  useEffect(() => {
    const un = getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (!focused) {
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
                  {VIEW_TITLE[view]}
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
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function Header({ game }: { game: GameState | null }) {
  const pct = game && game.xpForLevel > 0 ? (game.xpIntoLevel / game.xpForLevel) * 100 : 100;
  return (
    <div className="border-b border-line px-4 pb-3 pt-3.5">
      <div className="flex items-center gap-3">
        <div className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-[12px] bg-accent-soft">
          <CloudyPet pose={AVATAR_POSE} size={38} portrait />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[1rem] font-extrabold leading-tight">Cloudy</p>
          <p className="text-[0.78rem] text-muted">{game ? `Level ${game.level}` : "Loading…"}</p>
        </div>
        <span className="flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1 text-[0.8rem] font-bold tabular-nums">
          <Coins size={14} className="text-[#d99a00]" aria-hidden />
          {game?.coins.toLocaleString() ?? "—"}
        </span>
      </div>
      {game && game.streakDays > 0 && (
        <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[0.72rem] font-semibold">
          <Flame size={12} className="text-[#e8590c]" aria-hidden />
          {game.streakDays} day streak{game.streakBonusPct > 0 && ` +${game.streakBonusPct}%`}
        </p>
      )}
      <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label="Level progress" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <motion.div className="h-full rounded-full bg-accent" initial={false} animate={{ width: `${pct}%` }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
      </div>
      {game && (
        <div className="mt-1 flex justify-between text-[0.7rem] text-muted tabular-nums">
          <span>
            {game.xpIntoLevel} / {game.xpForLevel || "max"} XP
          </span>
          {game.xpForLevel > 0 && (
            <span>
              {game.xpForLevel - game.xpIntoLevel} XP to level {game.level + 1}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function Home({ game, go }: { game: GameState | null; go: (v: View) => void }) {
  const [claiming, setClaiming] = useState<string | null>(null);
  const claim = (id: string) => {
    setClaiming(id);
    invoke("game_claim", { questId: id })
      .catch(() => undefined)
      .finally(() => setClaiming(null));
  };
  return (
    <>
      {game && (
        <section className="px-2 pb-1 pt-2.5" aria-labelledby="tasks-h">
          <h2 id="tasks-h" className="mb-1.5 text-[0.76rem] font-bold text-muted">Today's tasks</h2>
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
                        {claiming === q.id ? "…" : "Claim +15 XP"}
                      </button>
                    ) : (
                      <span className="text-[0.72rem] tabular-nums text-muted">
                        {q.claimed ? <Check size={14} className="text-accent" aria-label="Claimed" /> : `${q.progress}/${q.goal}`}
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
        <MenuItem icon={<ShoppingBag size={17} />} label="Rewards & store" onClick={() => void invoke("open_window", { label: "store" })} />
        <MenuItem icon={<Timer size={17} />} label="Start focus" onClick={() => void invoke("focus_command", { command: { type: "start" } })} />
        <MenuItem icon={<Plug size={17} />} label="Connect agents" chevron onClick={() => go("agents")} />
        <MenuItem icon={<Bell size={17} />} label="Reminders" chevron onClick={() => go("reminders")} />
        <MenuItem icon={<Palette size={17} />} label="Menu theme" chevron onClick={() => go("theme")} />
        <MenuItem icon={<FlaskConical size={17} />} label="Pet lab" onClick={() => void invoke("open_window", { label: "lab" })} />
        <MenuItem icon={<Power size={17} />} label="Quit Cloudy" onClick={() => void invoke("app_quit")} />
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

const REMINDER_LABEL: Record<ReminderView["kind"], string> = {
  water: "Drink water",
  stretch: "Stretch",
  eyes: "Rest your eyes",
  posture: "Posture check",
};

function RemindersView() {
  const [rows, setRows] = useState<ReminderView[]>([]);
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
            <span className="text-[0.86rem] font-semibold">{REMINDER_LABEL[r.kind]}</span>
            <Switch on={r.enabled} label={REMINDER_LABEL[r.kind]} onChange={(on) => set(r, { enabled: on })} />
          </div>
          <div className={`mt-1.5 flex items-center gap-2 text-[0.78rem] text-muted ${r.enabled ? "" : "opacity-50"}`}>
            Every
            <button type="button" aria-label="Less often" disabled={!r.enabled} onClick={() => set(r, { intervalMin: Math.max(5, r.intervalMin - 5) })} className="grid h-6 w-6 place-items-center rounded-full hover:bg-surface">
              <Minus size={13} aria-hidden />
            </button>
            <span className="w-14 text-center font-bold tabular-nums text-ink">{r.intervalMin} min</span>
            <button type="button" aria-label="More often" disabled={!r.enabled} onClick={() => set(r, { intervalMin: Math.min(240, r.intervalMin + 5) })} className="grid h-6 w-6 place-items-center rounded-full hover:bg-surface">
              <Plus size={13} aria-hidden />
            </button>
          </div>
        </li>
      ))}
      <p className="px-2 pt-1 text-[0.72rem] leading-snug text-muted">Reminders pause while you're away and wait until full-screen apps close.</p>
    </ul>
  );
}

// ----------------------------------------------------------------- agents

const AGENT_HINT: Record<AgentId, string> = {
  claude: "Claude Code CLI",
  codex: "Codex CLI and app",
  gemini: "Gemini CLI",
  antigravity: "Coming soon",
};

function AgentsView() {
  const [rows, setRows] = useState<HookStatus[]>([]);
  const [busy, setBusy] = useState<AgentId | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!isTauri()) return;
    void invoke<HookStatus[]>("hooks_status").then(setRows);
  }, []);
  useEffect(load, [load]);

  const toggle = (row: HookStatus) => {
    setBusy(row.agent);
    setError(null);
    invoke<HookStatus>(row.installed ? "hooks_uninstall" : "hooks_install", { agent: row.agent })
      .then((s) => setRows((all) => all.map((r) => (r.agent === s.agent ? s : r))))
      .catch((e: unknown) => setError(String(e)))
      .finally(() => setBusy(null));
  };

  return (
    <div className="px-1">
      <p className="mb-2 flex gap-2 rounded-[12px] bg-accent-soft px-3 py-2.5 text-[0.76rem] leading-snug">
        <ShieldCheck size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden />
        Cloudy only sees whether an agent is working, waiting or done. It never reads your prompts, replies or code.
      </p>
      <ul className="flex flex-col gap-1.5">
        {rows.map((r) => {
          const soon = r.agent === "antigravity";
          return (
            <li key={r.agent} className="flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-[0.86rem] font-semibold">{AGENT_LABEL[r.agent]}</p>
                <p className="text-[0.72rem] text-muted">
                  {r.error ?? (soon ? AGENT_HINT[r.agent] : r.available ? (r.installed ? "Connected" : AGENT_HINT[r.agent]) : "Not installed on this PC")}
                </p>
              </div>
              {!soon && (
                <Switch
                  on={r.installed}
                  label={`Connect ${AGENT_LABEL[r.agent]}`}
                  disabled={!r.available || busy === r.agent}
                  onChange={() => toggle(r)}
                />
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="mt-2 px-2 text-[0.76rem] text-[#c2253a]">
          {error}
        </p>
      )}
      <p className="mt-2 px-2 text-[0.72rem] leading-snug text-muted">
        Your existing hooks stay untouched. Turning a switch off restores your original config.
      </p>
    </div>
  );
}

function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-10 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-40 ${on ? "bg-accent" : "bg-surface ring-1 ring-line"}`}
    >
      <span className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-[left] duration-200" style={{ left: on ? 18 : 2 }} />
    </button>
  );
}
