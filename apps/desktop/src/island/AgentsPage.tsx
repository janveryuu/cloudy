import { AgentMark, formatTokens, statusMeta } from "../components/AgentCards";
import { AGENT_LABEL, resetsIn, type AgentSnapshot, type AgentId } from "../lib/agents";

export function AgentsPage({ snapshot }: { snapshot: AgentSnapshot }) {
  const sessions = snapshot.sessions.slice(0, 4);
  const limits = (["claude", "codex"] as AgentId[])
    .map((a) => ({ agent: a, u: snapshot.usage.find((x) => x.agent === a) }))
    .filter((x) => x.u?.session);

  return (
    <div className="flex h-full gap-5">
      <div className="min-w-0 flex-1">
        <h3 className="text-[0.78rem] font-bold text-[var(--island-muted)]">Agents</h3>
        {sessions.length === 0 ? (
          <p className="mt-2 max-w-[260px] text-[0.82rem] leading-snug text-[var(--island-muted)]">
            Nothing running. Start Claude, Codex or Gemini and Cloudy will follow along.
          </p>
        ) : (
          <ul className="mt-1.5 flex flex-col gap-0.5">
            {sessions.map((s) => {
              const meta = statusMeta(s.status);
              return (
                <li key={`${s.agent}-${s.id}`} className="flex items-center gap-2 py-[3px] text-[0.82rem]">
                  <AgentMark agent={s.agent} />
                  <span className="min-w-0 flex-1 truncate font-semibold text-[var(--island-text)]">
                    {s.project ?? AGENT_LABEL[s.agent]}
                  </span>
                  {s.tokens > 0 && <span className="tabular-nums text-[var(--island-muted)]">{formatTokens(s.tokens)}</span>}
                  <span className="inline-flex w-[104px] shrink-0 items-center justify-end gap-1.5 font-semibold" style={{ color: islandColor(meta.color) }}>
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: islandColor(meta.color) }} aria-hidden />
                    {meta.label}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {limits.length > 0 && (
        <div className="flex w-[120px] shrink-0 flex-col gap-2.5 pt-0.5">
          {limits.map(({ agent, u }) => {
            const left = Math.round(100 - (u?.session?.usedPercent ?? 0));
            const reset = resetsIn(u?.session?.resetsAt ?? null);
            return (
              <div key={agent}>
                <div className="flex items-center justify-between text-[0.74rem]">
                  <span className="flex items-center gap-1 font-semibold text-[var(--island-text)]">
                    <AgentMark agent={agent} size={12} />
                    {AGENT_LABEL[agent]}
                  </span>
                  <span className="tabular-nums text-[var(--island-muted)]">{left}%</span>
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full rounded-full bg-white transition-[width] duration-500" style={{ width: `${left}%` }} />
                </div>
                {reset && <p className="mt-0.5 text-[0.66rem] text-[var(--island-muted)]">resets {reset}</p>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Muted theme colour for idle reads poorly on black; brighten it. */
function islandColor(c: string) {
  return c === "var(--text-muted)" ? "var(--island-muted)" : c;
}
