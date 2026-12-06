import { useState } from "react";
import { Cloud, RotateCcw, ShieldCheck } from "lucide-react";
import { AccountSection, useAccount } from "../../components/AccountSection";
import { AgentsView } from "../../components/AgentsView";
import { DataView } from "../../components/DataView";
import { HelpView } from "../../components/HelpView";
import { RemindersView } from "../../components/RemindersView";
import { useGame } from "../../lib/game";
import { useSettings } from "../../lib/settings";
import type { FaqTarget } from "../../lib/faq";
import type { Section } from "../nav";
import { AgentsLive } from "./Overview";
import { Card, CardTitle, PageHeader, Skeleton } from "../ui";

export function AgentsPage() {
  return (
    <div className="mx-auto max-w-[1080px]">
      <PageHeader
        eyebrow="Agents"
        title="Connect your AI agents"
        body="Cloudy adds a tiny hook so your pet knows when an agent is working, needs you, or is done. Turning one off puts your config back exactly as it was."
      />
      <div className="flex flex-col gap-4">
        <Card labelledBy="live-h">
          <CardTitle id="live-h">Right now</CardTitle>
          <AgentsLive />
        </Card>
        <Card labelledBy="connect-h">
          <CardTitle id="connect-h">Connections</CardTitle>
          <AgentsView />
        </Card>
      </div>
    </div>
  );
}

export function RemindersPage() {
  return (
    <div className="mx-auto max-w-[860px]">
      <PageHeader eyebrow="Reminders" title="Look after yourself" body="Your pet pops up with a short nudge. Each one you follow earns XP and coins." />
      <Card>
        <RemindersView />
      </Card>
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
              Cloud sync isn't available in this build. Your progress is saved on this PC, and you can export a backup from Data & privacy.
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

export function DataPage() {
  return (
    <div className="mx-auto max-w-[860px]">
      <PageHeader eyebrow="Data & privacy" title="Your data, your call" body="Back up everything to a file, restore it on another PC, or wipe it. Cloudy counts things; it never reads your content." />
      <Card>
        <DataView withAccount={false} />
      </Card>
    </div>
  );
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
