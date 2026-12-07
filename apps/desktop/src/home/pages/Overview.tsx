import { useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowRight, Bell, Check, Coins, Flame, FlaskConical, Pause, Play, ShoppingBag, Sparkles, Sprout, Zap } from "lucide-react";
import { LivePet, usePetController } from "@cloudy/pet-rig";
import { AGENT_LABEL, focusFor, useAgentSnapshot, type AgentId } from "../../lib/agents";
import { AgentMark, statusMeta } from "../../components/AgentCards";
import { useGame } from "../../lib/game";
import { useSettings, petName } from "../../lib/settings";
import { formatClock, PHASE_LABEL, useFocus, useRemaining } from "../../lib/focus";
import { useAccount } from "../../components/AccountSection";
import { UpdateBanner } from "../../components/UpdateBanner";
import { useCompanions } from "../companions";
import { DESKTOP_LABEL, useDesktopSetup, type DesktopSetup } from "../pickers";
import type { Section } from "../nav";
import { Bar, Card, CardTitle, Segmented, Skeleton } from "../ui";

function greeting(h = new Date().getHours()) {
  if (h < 5) return "Working late";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

const AGENTS: AgentId[] = ["claude", "codex", "gemini", "antigravity"];

export function Overview({ go }: { go: (s: Section) => void }) {
  const [settings] = useSettings();
  const game = useGame();
  const account = useAccount();
  const [companions, launch] = useCompanions();
  const [desktop, setDesktop] = useDesktopSetup();
  const engine = usePetController({ agentStatus: "idle", effort: "medium" });
  const firstName = account?.signedIn && account.name ? account.name.split(/\s+/)[0] : null;
  const pct = game && game.xpForLevel > 0 ? (game.xpIntoLevel / game.xpForLevel) * 100 : 100;

  return (
    <div className="mx-auto max-w-[1180px]">
      <UpdateBanner />
      <header className="mb-6">
        <p className="text-[0.76rem] font-extrabold uppercase tracking-[0.16em] text-accent">Overview</p>
        <h1 className="mt-1 text-[2rem] font-black leading-tight tracking-[-0.03em]">
          {greeting()}
          {firstName ? `, ${firstName}` : ""}
        </h1>
      </header>

      <div className="grid grid-cols-12 gap-4">
        {/* Hero */}
        <Card className="relative col-span-12 overflow-hidden @3xl:col-span-8" labelledBy="hero-h">
          <div className="flex items-center gap-6">
            <button type="button" aria-label={`Pat ${petName(settings)}`} onClick={() => engine.perform("cheer")} className="relative grid h-[180px] w-[190px] shrink-0 place-items-center">
              <span className="absolute inset-6 rounded-full bg-accent-soft blur-2xl" aria-hidden />
              <span className="relative -my-6">
                <LivePet engine={engine} size={200} kind={settings["pet.main"]} title={petName(settings)} classic={settings["pet.classic"]} />
              </span>
            </button>
            <div className="min-w-0 flex-1">
              <h2 id="hero-h" className="text-[1.45rem] font-black tracking-[-0.02em]">
                {petName(settings)}
              </h2>
              {game ? (
                <>
                  <p className="text-[0.9rem] text-muted">
                    Level {game.level} · {game.xpForLevel > 0 ? `${game.xpForLevel - game.xpIntoLevel} XP to level ${game.level + 1}` : "Max level"}
                  </p>
                  <div className="mt-3">
                    <Bar pct={pct} label="Level progress" />
                    <p className="mt-1.5 text-[0.76rem] tabular-nums text-muted">
                      {game.xpIntoLevel} / {game.xpForLevel || "max"} XP
                    </p>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Stat icon={<Coins size={16} className="text-[#d99a00]" />} label="Coins" value={game.coins.toLocaleString()} />
                    <Stat icon={<Flame size={16} className="text-[#e8590c]" />} label="Streak" value={`${game.streakDays} day${game.streakDays === 1 ? "" : "s"}${game.streakBonusPct ? ` · +${game.streakBonusPct}%` : ""}`} />
                    <Stat icon={<Zap size={16} className="text-accent" />} label="Today" value={`${game.todayXp} XP`} />
                  </div>
                </>
              ) : (
                <div className="mt-3 flex flex-col gap-2">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="h-2.5" />
                  <Skeleton className="h-9 w-72" />
                </div>
              )}
            </div>
          </div>
        </Card>

        {/* Companions */}
        <Card className="col-span-12 flex flex-col @3xl:col-span-4" labelledBy="comp-h">
          <CardTitle id="comp-h">On your desktop</CardTitle>
          {companions ? (
            <>
              <p className="flex items-center gap-2 text-[0.88rem] font-semibold">
                <span className={`h-2.5 w-2.5 rounded-full ${companions.launched ? "bg-[#2e9d5b]" : "bg-[var(--text-muted)]"}`} aria-hidden />
                {companions.launched ? "Out on your desktop" : "Resting"}
              </p>
              <div className="mt-3">
                <Segmented<DesktopSetup>
                  size="sm"
                  label="On your desktop"
                  value={desktop}
                  onChange={setDesktop}
                  options={[
                    { id: "pet", label: "Pet", hint: DESKTOP_LABEL.pet.body },
                    { id: "both", label: "+ Island", hint: DESKTOP_LABEL.both.body },
                    { id: "all", label: "+ Dock", hint: DESKTOP_LABEL.all.body },
                  ]}
                />
              </div>
              <p className="mt-2 text-[0.78rem] leading-snug text-muted">{DESKTOP_LABEL[desktop].body}</p>
              <div className="flex-1" />
              <button type="button" onClick={() => launch(true)} className="btn-accent mt-4 flex h-11 items-center justify-center gap-2 rounded-[14px] text-[0.9rem] font-extrabold">
                <Sparkles size={16} aria-hidden /> {companions.launched ? "Back to the desktop" : `Launch ${petName(settings)}`}
              </button>
            </>
          ) : (
            <Skeleton className="h-28" />
          )}
        </Card>

        {/* Today's tasks */}
        <Card className="col-span-12 @3xl:col-span-7" labelledBy="tasks-h">
          <CardTitle id="tasks-h" hint={game && <span className="text-[0.78rem] font-semibold text-muted">{game.quests.filter((q) => q.claimed).length}/{game.quests.length} done</span>}>
            Today's tasks
          </CardTitle>
          <Quests />
        </Card>

        {/* Focus */}
        <Card className="col-span-12 @3xl:col-span-5" labelledBy="focus-h">
          <CardTitle id="focus-h" hint={<LinkButton onClick={() => go("focus")}>Open</LinkButton>}>
            Focus
          </CardTitle>
          <FocusMini />
        </Card>

        {/* Quick actions */}
        <div className="col-span-12 grid grid-cols-2 gap-4 @5xl:grid-cols-4">
          <Quick icon={<Sprout size={20} />} title="Farm" body="Plant, water, harvest" onClick={() => go("farm")} />
          <Quick icon={<ShoppingBag size={20} />} title="Rewards & store" body="Outfits, friends, auras" onClick={() => go("store")} />
          <Quick icon={<Bell size={20} />} title="Reminders" body="Water, stretch, eyes" onClick={() => go("reminders")} />
          <Quick icon={<FlaskConical size={20} />} title="Pet lab" body="Try every pose" onClick={() => go("lab")} />
        </div>

        {/* Agents */}
        <Card className="col-span-12" labelledBy="agents-h">
          <CardTitle id="agents-h" hint={<LinkButton onClick={() => go("agents")}>Manage</LinkButton>}>
            Agents right now
          </CardTitle>
          <AgentsLive />
        </Card>
      </div>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <span className="flex items-center gap-2 rounded-[12px] bg-surface-2 px-3 py-2 text-[0.84rem]">
      <span aria-hidden>{icon}</span>
      <span className="text-muted">{label}</span>
      <span className="font-extrabold tabular-nums">{value}</span>
    </span>
  );
}

function LinkButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-1 rounded-[8px] px-1.5 py-0.5 text-[0.8rem] font-bold text-accent hover:bg-accent-soft">
      {children} <ArrowRight size={14} aria-hidden />
    </button>
  );
}

function Quick({ icon, title, body, onClick }: { icon: ReactNode; title: string; body: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="glass-card glass-card-hover flex items-center gap-3.5 p-4 text-left">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-accent-soft text-accent" aria-hidden>
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-[0.93rem] font-extrabold">{title}</span>
        <span className="block truncate text-[0.78rem] text-muted">{body}</span>
      </span>
    </button>
  );
}

function Quests() {
  const game = useGame();
  const [claiming, setClaiming] = useState<string | null>(null);
  if (!game) {
    return (
      <div className="flex flex-col gap-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-14" />
        ))}
      </div>
    );
  }
  const claim = (id: string) => {
    if (claiming) return;
    setClaiming(id);
    invoke("game_claim", { questId: id })
      .catch(() => undefined)
      .finally(() => setClaiming(null));
  };
  return (
    <ul className="flex flex-col gap-2">
      {game.quests.map((q) => {
        const done = q.progress >= q.goal;
        return (
          <li key={q.id} className="rounded-[14px] bg-surface-2 px-3.5 py-3">
            <div className="flex items-center gap-3 text-[0.88rem]">
              <span className={`min-w-0 flex-1 truncate ${q.claimed ? "text-muted line-through" : "font-bold"}`}>{q.label}</span>
              {done && !q.claimed ? (
                <button type="button" disabled={claiming === q.id} onClick={() => claim(q.id)} className="btn-accent h-8 rounded-full px-3.5 text-[0.76rem] font-extrabold">
                  {claiming === q.id ? "Claiming…" : "Claim +15 XP"}
                </button>
              ) : q.claimed ? (
                <Check size={17} className="text-accent" aria-label="Claimed" />
              ) : (
                <span className="text-[0.8rem] font-semibold tabular-nums text-muted">
                  {q.progress}/{q.goal}
                </span>
              )}
            </div>
            {!q.claimed && (
              <div className="mt-2">
                <Bar thin pct={(q.progress / q.goal) * 100} label={`${q.label} progress`} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function FocusMini() {
  const [focus, send] = useFocus();
  const remaining = useRemaining(focus);
  return (
    <div className="flex items-center gap-5">
      <div className="min-w-0 flex-1">
        <p className="text-[0.8rem] font-bold text-muted">{PHASE_LABEL[focus.phase]}</p>
        <p className="font-clock text-[2.6rem] font-extrabold leading-none tabular-nums tracking-[-0.03em]">{formatClock(remaining)}</p>
        <p className="mt-1.5 text-[0.78rem] text-muted">{focus.completedWork} sessions done today</p>
      </div>
      <button
        type="button"
        onClick={() => send({ type: focus.running ? "pause" : "start" })}
        aria-label={focus.running ? "Pause focus" : "Start focus"}
        className="btn-accent grid h-14 w-14 place-items-center rounded-full"
      >
        {focus.running ? <Pause size={22} aria-hidden /> : <Play size={22} className="translate-x-[1px]" aria-hidden />}
      </button>
    </div>
  );
}

export function AgentsLive() {
  const snap = useAgentSnapshot();
  return (
    <ul className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
      {AGENTS.map((a) => {
        const f = focusFor(snap, a);
        const meta = statusMeta(f.status);
        return (
          <li key={a} className="flex items-center gap-3 rounded-[14px] bg-surface-2 px-3.5 py-3">
            <span className="grid h-9 w-9 place-items-center rounded-[11px] bg-[var(--card-hover)]">
              <AgentMark agent={a} size={18} />
            </span>
            <span className="min-w-0">
              <span className="block text-[0.88rem] font-extrabold">{AGENT_LABEL[a]}</span>
              <span className="flex items-center gap-1.5 text-[0.76rem] font-semibold text-muted">
                <span className="h-2 w-2 rounded-full" style={{ background: meta.color }} aria-hidden />
                {meta.label}
                {f.workingCount > 1 && <span className="text-muted">· {f.workingCount}</span>}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
