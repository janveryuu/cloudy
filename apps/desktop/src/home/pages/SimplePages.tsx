import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import privacyMd from "../../../../../PRIVACY.md?raw";
import { friendly } from "../../lib/errors";
import { Bot, Check, ChevronRight, ClipboardList, Cloud, Download, EyeOff, HardDrive, Keyboard, LoaderCircle, Moon, Music, RotateCcw, ShieldCheck, UserX } from "lucide-react";
import { AccountSection, useAccount } from "../../components/AccountSection";
import { AgentsView } from "../../components/AgentsView";
import { HelpView } from "../../components/HelpView";
import { RemindersView } from "../../components/RemindersView";
import { useGame } from "../../lib/game";
import { useSettings } from "../../lib/settings";
import type { FaqTarget } from "../../lib/faq";
import type { Section } from "../nav";
import { AgentsLive } from "./Overview";
import { Card, CardTitle, PageHeader, Skeleton, ToggleRow } from "../ui";

export function AgentsPage() {
  return (
    <div className="mx-auto max-w-[1080px]">
      <PageHeader
        eyebrow="Agents"
        title="Connect your AI agents"
        body="Flip a switch and Cloudy adds a tiny hook to that agent's settings, so your pet knows when it's working, needs you, or is done. It works right away for new sessions."
      />
      <div className="flex flex-col gap-4">
        <Card labelledBy="live-h">
          <CardTitle id="live-h">Right now</CardTitle>
          <AgentsLive />
        </Card>
        <Card labelledBy="connect-h">
          <CardTitle id="connect-h">Connections</CardTitle>
          <AgentsView variant="cards" />
        </Card>
      </div>
    </div>
  );
}

export function RemindersPage() {
  const [settings, set] = useSettings();
  const quiet = settings["quiet.enabled"] === "1";
  const hours = Array.from({ length: 24 }, (_, h) => h);
  const fmt = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return (
    <div className="mx-auto max-w-[1080px]">
      <PageHeader eyebrow="Reminders" title="Look after yourself" body="Your pet pops up with a short nudge. Pick how often with one click. Each one you follow earns XP and coins." />
      <div className="flex flex-col gap-4">
        <RemindersView variant="cards" />
        <Card labelledBy="quiet-h">
          <ToggleRow
            icon={<Moon size={18} />}
            title="Quiet hours"
            body="No nudges during these hours. Reminders also pause while you're away and wait until full-screen apps close."
            on={quiet}
            onChange={(on) => set("quiet.enabled", on ? "1" : "0")}
          />
          {quiet && (
            <div className="mt-1 flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-4 text-[0.88rem] font-semibold">
              <label className="flex items-center gap-2">
                From
                <select value={settings["quiet.from"]} onChange={(e) => set("quiet.from", e.target.value)} className="h-10 rounded-[12px] border border-[var(--card-border)] bg-[var(--card)] px-3 font-bold outline-none focus:ring-2 focus:ring-[var(--ring)]">
                  {hours.map((h) => (
                    <option key={h} value={String(h)}>
                      {fmt(h)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2">
                to
                <select value={settings["quiet.to"]} onChange={(e) => set("quiet.to", e.target.value)} className="h-10 rounded-[12px] border border-[var(--card-border)] bg-[var(--card)] px-3 font-bold outline-none focus:ring-2 focus:ring-[var(--ring)]">
                  {hours.map((h) => (
                    <option key={h} value={String(h)}>
                      {fmt(h)}
                    </option>
                  ))}
                </select>
              </label>
              {settings["quiet.from"] === settings["quiet.to"] && <span role="alert" className="text-[0.8rem] text-accent">Pick two different times.</span>}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

export function AccountPage() {
  const account = useAccount();
  const game = useGame();
  return (
    <div className="mx-auto max-w-[860px]">
      <PageHeader eyebrow="Account" title="Your Cloudy profile" body="An account is optional and free. It only exists to keep progress in sync between your PCs." />
      <div className="flex flex-col gap-4">
        <Card labelledBy="progress-h">
          <CardTitle id="progress-h">Progress on this PC</CardTitle>
          {game ? (
            <dl className="grid grid-cols-3 gap-3">
              <Fact label="Level" value={`${game.level}`} />
              <Fact label="Total XP" value={game.xpTotal.toLocaleString()} />
              <Fact label="Coins" value={game.coins.toLocaleString()} />
            </dl>
          ) : (
            <Skeleton className="h-20" />
          )}
        </Card>
        <Card labelledBy="sync-h">
          <CardTitle id="sync-h">Cloud sync</CardTitle>
          {!account ? (
            <Skeleton className="h-24" />
          ) : account.configured ? (
            <AccountSection />
          ) : (
            <p className="flex gap-2.5 rounded-[14px] bg-surface-2 p-3.5 text-[0.86rem] leading-snug text-muted">
              <Cloud size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden />
              Cloud sync isn't available in this build. Your progress is saved on this PC, and you can get a copy of your data from Data & privacy.
            </p>
          )}
        </Card>
        <p className="flex gap-2 px-1 text-[0.8rem] leading-snug text-muted">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden />
          Notes, clipboard history and agent activity never leave this PC, signed in or not.
        </p>
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[14px] bg-surface-2 px-4 py-3">
      <dt className="text-[0.78rem] font-bold text-muted">{label}</dt>
      <dd className="mt-0.5 text-[1.4rem] font-black tabular-nums tracking-[-0.02em]">{value}</dd>
    </div>
  );
}

const AT_A_GLANCE: { icon: typeof Cloud; title: string; body: string }[] = [
  { icon: HardDrive, title: "Stored on this PC", body: "Level, coins, wardrobe, farm, settings, notes, clipboard history (7 days) and counts of agent events. Kept in Cloudy's app data folder." },
  { icon: Cloud, title: "Synced if you sign in", body: "Level, coins, wardrobe, farm and settings, in a cloud save only your account can read. Signing in is optional." },
  { icon: EyeOff, title: "Never collected", body: "Your prompts, agent replies, code, file contents, or which keys you press. No analytics, no ads, no tracking." },
];

export function DataPage({ go }: { go: (s: Section) => void }) {
  const [settings, set] = useSettings();
  const [clipPaused, setClipPaused] = useState<boolean | null>(null);
  const [exporting, setExporting] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void invoke<boolean>("clipboard_paused").then(setClipPaused).catch(() => setClipPaused(false));
  }, []);
  const toggleClip = (on: boolean) => {
    setClipPaused(!on);
    void invoke<boolean>("clipboard_set_paused", { paused: !on }).then(setClipPaused).catch(() => setClipPaused(on));
  };
  const exportData = async () => {
    if (exporting === "busy") return;
    setExporting("busy");
    setError(null);
    try {
      const path = await invoke<string | null>("backup_export");
      setExporting(path ? "done" : "idle");
      if (path) window.setTimeout(() => setExporting("idle"), 2500);
    } catch (e) {
      setExporting("idle");
      setError(friendly(e));
    }
  };
  return (
    <div className="mx-auto max-w-[1080px]">
      <PageHeader eyebrow="Data & privacy" title="Your data, your call" body="Cloudy is built to count, not read. Here's exactly what it keeps, what each feature uses, and how to control it." />
      <div className="flex flex-col gap-4">
        <section aria-label="At a glance" className="grid grid-cols-1 gap-3 @3xl:grid-cols-3">
          {AT_A_GLANCE.map(({ icon: Icon, title, body }) => (
            <div key={title} className="glass-card flex flex-col gap-2.5 p-5">
              <span className="grid h-11 w-11 place-items-center rounded-[14px] bg-accent-soft text-accent" aria-hidden>
                <Icon size={20} />
              </span>
              <h2 className="text-[0.98rem] font-extrabold">{title}</h2>
              <p className="text-[0.82rem] leading-relaxed text-muted">{body}</p>
            </div>
          ))}
        </section>

        <Card labelledBy="use-h">
          <CardTitle id="use-h">What each feature uses</CardTitle>
          <div className="divide-y divide-[var(--border)]">
            <ToggleRow
              icon={<Keyboard size={18} />}
              title="Typing reactions"
              body="Counts key presses and scroll amount so your pet types along. Never which keys. Never leaves this PC."
              on={settings["activity.enabled"] === "1"}
              onChange={(on) => set("activity.enabled", on ? "1" : "0")}
            />
            <ToggleRow
              icon={<ClipboardList size={18} />}
              title="Clipboard history"
              body="Keeps what you copy for 7 days, on this PC only, so you can paste it again from the menu. Skips apps that ask not to be recorded, like password managers."
              on={clipPaused === false}
              disabled={clipPaused === null}
              onChange={toggleClip}
            />
            <div className="flex items-center gap-3.5 py-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-accent-soft text-accent" aria-hidden>
                <Bot size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[0.93rem] font-bold">AI agents</p>
                <p className="mt-0.5 text-[0.8rem] leading-snug text-muted">Status events only: working, needs you, done. Connected per agent.</p>
              </div>
              <button type="button" onClick={() => go("agents")} className="btn-ghost flex h-9 items-center gap-1 rounded-[11px] px-3 text-[0.82rem] font-bold">
                Manage <ChevronRight size={15} aria-hidden />
              </button>
            </div>
            <div className="flex items-center gap-3.5 py-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-accent-soft text-accent" aria-hidden>
                <Music size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[0.93rem] font-bold">Music</p>
                <p className="mt-0.5 text-[0.8rem] leading-snug text-muted">The song title and artist Windows already shows in its media controls, to display on the island and dock.</p>
              </div>
            </div>
          </div>
        </Card>

        <Card labelledBy="rights-h">
          <CardTitle id="rights-h">Your rights</CardTitle>
          <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2">
            <button type="button" onClick={() => void exportData()} disabled={exporting === "busy"} className="glass-card glass-card-hover flex items-start gap-3 p-4 text-left disabled:opacity-70">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-accent-soft text-accent" aria-hidden>
                {exporting === "busy" ? <LoaderCircle size={18} className="animate-spin" /> : exporting === "done" ? <Check size={18} /> : <Download size={18} />}
              </span>
              <span>
                <span className="block text-[0.93rem] font-bold">{exporting === "done" ? "Saved" : "Get a copy of your data"}</span>
                <span className="mt-0.5 block text-[0.8rem] leading-snug text-muted">One file with everything Cloudy stores about you on this PC.</span>
              </span>
            </button>
            <button type="button" onClick={() => go("account")} className="glass-card glass-card-hover flex items-start gap-3 p-4 text-left">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-accent-soft text-accent" aria-hidden>
                <UserX size={18} />
              </span>
              <span>
                <span className="block text-[0.93rem] font-bold">Delete your account</span>
                <span className="mt-0.5 block text-[0.8rem] leading-snug text-muted">Removes your account and cloud save right away. Managed in Account.</span>
              </span>
            </button>
          </div>
          {error && (
            <p role="alert" className="mt-3 text-[0.8rem] text-[#c2253a]">
              {error}
            </p>
          )}
        </Card>

        <Card labelledBy="policy-h">
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
              <span>
                <span id="policy-h" className="block text-[1.02rem] font-extrabold tracking-[-0.01em]">
                  Privacy policy
                </span>
                <span className="block text-[0.8rem] text-muted">{POLICY_UPDATED}</span>
              </span>
              <ChevronRight size={18} className="text-muted transition-transform group-open:rotate-90" aria-hidden />
            </summary>
            <div className="mt-4 border-t border-[var(--border)] pt-4">
              <Markdown text={POLICY_BODY} />
            </div>
          </details>
        </Card>
      </div>
    </div>
  );
}

const POLICY_UPDATED = privacyMd.match(/_(Last updated:[^_]+)_/)?.[1] ?? "";
const POLICY_BODY = privacyMd.replace(/^# .*\n/, "").replace(/_Last updated:[^_]+_\n?/, "");

/** Tiny renderer for the policy: ## headings, - bullets, **bold**, `code`, paragraphs. */
function Markdown({ text }: { text: string }) {
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
      part.startsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part.startsWith("`") ? <code key={i} className="rounded bg-surface-2 px-1 text-[0.92em]">{part.slice(1, -1)}</code> : part,
    );
  const blocks = text.trim().split(/\n{2,}/);
  return (
    <div className="flex max-w-[72ch] flex-col gap-3 text-[0.86rem] leading-relaxed">
      {blocks.map((b, i) => {
        if (b.startsWith("## ")) return <h3 key={i} className="mt-2 text-[0.95rem] font-extrabold">{b.slice(3)}</h3>;
        const lines = b.split("\n");
        if (lines[0]?.startsWith("## ")) {
          return (
            <div key={i}>
              <h3 className="mt-2 text-[0.95rem] font-extrabold">{lines[0].slice(3)}</h3>
              <MdBody lines={lines.slice(1)} inline={inline} />
            </div>
          );
        }
        return <MdBody key={i} lines={lines} inline={inline} />;
      })}
    </div>
  );
}

function MdBody({ lines, inline }: { lines: string[]; inline: (s: string) => ReactNode }) {
  if (lines.every((l) => l.startsWith("- "))) {
    return (
      <ul className="mt-1 list-disc space-y-1 ps-5 text-muted">
        {lines.map((l, i) => (
          <li key={i}>{inline(l.slice(2))}</li>
        ))}
      </ul>
    );
  }
  return <p className="mt-1 text-muted">{inline(lines.join(" "))}</p>;
}

const FAQ_TO_SECTION: Record<FaqTarget, Section> = {
  agents: "agents",
  reminders: "reminders",
  pet: "pet",
  data: "data",
  theme: "appearance",
};

export function HelpPage({ go }: { go: (s: Section) => void }) {
  const [, set] = useSettings();
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="mx-auto max-w-[860px]">
      <PageHeader eyebrow="Help & FAQ" title="How can we help?" body="Search common questions, or send a bug report. Reports never include your notes, prompts or code." />
      <div className="flex flex-col gap-4">
        <Card>
          <HelpView go={(v) => go(FAQ_TO_SECTION[v])} />
        </Card>
        <Card labelledBy="setup-h">
          <CardTitle id="setup-h">Run setup again</CardTitle>
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 text-[0.86rem] text-muted">Walk through choosing a pet, companions, reminders and agents again. Your progress stays.</p>
            {confirm ? (
              <span className="flex gap-2">
                <button type="button" onClick={() => setConfirm(false)} className="btn-ghost h-10 rounded-[12px] px-4 text-[0.86rem] font-bold">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    set("onboarding.step", "pet");
                    set("onboarded", "0");
                  }}
                  className="btn-accent h-10 rounded-[12px] px-4 text-[0.86rem] font-extrabold"
                >
                  Start setup
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => setConfirm(true)} className="btn-ghost flex h-10 items-center gap-2 rounded-[12px] px-4 text-[0.86rem] font-bold">
                <RotateCcw size={16} aria-hidden /> Run setup
              </button>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
