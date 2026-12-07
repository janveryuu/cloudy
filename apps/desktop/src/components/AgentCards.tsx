import { forwardRef } from "react";
import type { AgentStatus } from "@cloudy/pet-rig";
import claudeLogo from "../assets/agents/claude.svg";
import codexLogo from "../assets/agents/codex.svg";
import geminiLogo from "../assets/agents/gemini.svg";
import antigravityLogo from "../assets/agents/antigravity.svg";
import { AGENT_LABEL, resetsIn, type AgentId, type AgentSession, type UsageLimits, type UsageWindow } from "../lib/agents";

/** Official brand logos (LobeHub icons, MIT), bundled so nothing loads from the network. */
const AGENT_LOGO: Record<AgentId, string> = {
  claude: claudeLogo,
  codex: codexLogo,
  gemini: geminiLogo,
  antigravity: antigravityLogo,
};

/** Small per-agent brand logo. Decorative: the agent's name is always shown next to it. */
export function AgentMark({ agent, size = 14 }: { agent: AgentId; size?: number }) {
  return <img src={AGENT_LOGO[agent]} width={size} height={size} alt="" aria-hidden draggable={false} className="shrink-0 select-none" />;
}

const STATUS_META: Record<AgentStatus, { label: string; color: string }> = {
  idle: { label: "Idle", color: "var(--text-muted)" },
  thinking: { label: "Thinking", color: "#8a5cff" },
  reading: { label: "Reading files", color: "#2f7de1" },
  searching: { label: "Searching", color: "#0f8f8a" },
  running: { label: "Running", color: "#c27a00" },
  writing: { label: "Writing code", color: "#d9622b" },
  delegating: { label: "Working with a helper", color: "#5b6bd6" },
  compacting: { label: "Tidying its memory", color: "#7a7f99" },
  "needs-you": { label: "Needs you", color: "#e0334d" },
  done: { label: "Done", color: "#2e9d5b" },
  error: { label: "Error", color: "#e0334d" },
};

export function statusMeta(s: AgentStatus) {
  return STATUS_META[s];
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return `${n}`;
}

const cardClass =
  "theme-panel w-[200px] rounded-[14px] p-3 text-ink";

function UsageRow({ label, w }: { label: string; w: UsageWindow }) {
  const left = Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
  const reset = resetsIn(w.resetsAt);
  const low = left <= 15;
  return (
    <div className="mt-1.5">
      <div className="flex items-baseline justify-between gap-2 text-[0.74rem]">
        <span className="font-semibold">
          {label}
          {reset && <span className="ml-1 font-normal text-muted">resets {reset}</span>}
        </span>
        <span className="font-bold tabular-nums" style={low ? { color: "#e0334d" } : undefined}>
          {left}% left
        </span>
      </div>
      <div className="mt-1 h-[5px] overflow-hidden rounded-full bg-surface-2" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={left} aria-label={`${label} remaining`}>
        <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${left}%`, background: low ? "#e0334d" : "var(--accent)" }} />
      </div>
    </div>
  );
}

export const UsageCard = forwardRef<HTMLDivElement, { usage: UsageLimits[] }>(function UsageCard({ usage }, ref) {
  const agents: AgentId[] = ["claude", "codex"];
  return (
    <div ref={ref} className={cardClass}>
      <h3 className="text-[0.7rem] font-extrabold uppercase tracking-[0.06em] text-muted">Usage</h3>
      {agents.map((a) => {
        const u = usage.find((x) => x.agent === a);
        return (
          <section key={a} className="mt-2.5 first-of-type:mt-2">
            <div className="flex items-center gap-1.5 text-[0.8rem] font-bold">
              <AgentMark agent={a} />
              {AGENT_LABEL[a]}
            </div>
            {u?.session || u?.weekly ? (
              <>
                {u.session && <UsageRow label="Session" w={u.session} />}
                {u.weekly && <UsageRow label="Weekly" w={u.weekly} />}
              </>
            ) : (
              <p className="mt-1 text-[0.72rem] leading-snug text-muted">Limits show after your next session.</p>
            )}
          </section>
        );
      })}
    </div>
  );
});

export const SessionsCard = forwardRef<HTMLDivElement, { sessions: AgentSession[] }>(function SessionsCard({ sessions }, ref) {
  const shown = sessions.slice(0, 5);
  return (
    <div ref={ref} className={cardClass}>
      <h3 className="text-[0.7rem] font-extrabold uppercase tracking-[0.06em] text-muted">Sessions</h3>
      {shown.length === 0 ? (
        <p className="mt-2 text-[0.75rem] leading-snug text-muted">No agent sessions right now.</p>
      ) : (
        <ul className="mt-1.5 flex flex-col">
          {shown.map((s) => {
            const meta = STATUS_META[s.status];
            return (
              <li key={`${s.agent}-${s.id}`} className="flex items-center gap-1.5 py-[5px] text-[0.76rem]">
                <AgentMark agent={s.agent} size={13} />
                <span className="min-w-0 flex-1 truncate font-semibold" title={s.project ?? s.id}>
                  {s.project ?? "Untitled"}
                </span>
                {s.tokens > 0 && <span className="tabular-nums text-muted">{formatTokens(s.tokens)}</span>}
                <span className="inline-flex shrink-0 items-center gap-1 font-semibold" style={{ color: meta.color }}>
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} aria-hidden />
                  {meta.label}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
});
