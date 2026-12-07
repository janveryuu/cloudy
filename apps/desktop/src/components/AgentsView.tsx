import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CircleCheck, Info, LoaderCircle, RotateCcw, ShieldCheck, TriangleAlert, Zap } from "lucide-react";
import { AgentMark } from "./AgentCards";
import { AGENT_LABEL, isTauri, type AgentId, type HookStatus } from "../lib/agents";
import { friendly } from "../lib/errors";

// ----------------------------------------------------------------- agents

const AGENT_HINT: Record<AgentId, string> = {
  claude: "Claude Code CLI",
  codex: "Codex CLI and app",
  gemini: "Gemini CLI",
  antigravity: "App, CLI and IDE",
};

export function AgentsView({ variant = "list" }: { variant?: "list" | "cards" }) {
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
      .catch((e: unknown) => setError(friendly(e)))
      .finally(() => setBusy(null));
  };

  // Live: refresh "last signal" while the page is open.
  useEffect(() => {
    if (variant !== "cards") return;
    const id = window.setInterval(load, 5000);
    return () => window.clearInterval(id);
  }, [variant, load]);

  if (variant === "cards") return <AgentGrid rows={rows} busy={busy} error={error} toggle={toggle} />;

  return (
    <div className="px-1">
      <p className="mb-2 flex gap-2 rounded-[12px] bg-accent-soft px-3 py-2.5 text-[0.76rem] leading-snug">
        <ShieldCheck size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden />
        Cloudy only sees whether an agent is working, waiting or done. It never reads your prompts, replies or code.
      </p>
      <ul className="flex flex-col gap-1.5">
        {rows.map((r) => {
          return (
            <li key={r.agent} className="flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-[0.86rem] font-semibold">{AGENT_LABEL[r.agent]}</p>
                <p className="text-[0.72rem] text-muted">
                  {r.error ?? (r.available ? (r.installed ? "Connected" : AGENT_HINT[r.agent]) : "Not installed on this PC")}
                </p>
              </div>
              <Switch
                on={r.installed}
                label={`Connect ${AGENT_LABEL[r.agent]}`}
                disabled={!r.available || busy === r.agent}
                onChange={() => toggle(r)}
              />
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

export function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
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

// ------------------------------------------------------------ Home cards

const ago = (ms: number) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

type Badge = { label: string; tone: "off" | "wait" | "live" | "warn" };

function badgeFor(r: HookStatus): Badge {
  if (r.error) return { label: "Needs attention", tone: "warn" };
  if (!r.available) return { label: "Not installed", tone: "off" };
  if (!r.installed) return { label: "Not connected", tone: "off" };
  if (r.lastSignal > 0) return { label: `Live · ${ago(r.lastSignal)}`, tone: "live" };
  return { label: "Connected · waiting for first signal", tone: "wait" };
}

const TONE: Record<Badge["tone"], string> = {
  off: "bg-surface-2 text-muted",
  wait: "bg-[#fff1cc] text-[#7a5300]",
  live: "bg-[#d9f5e3] text-[#17663a]",
  warn: "bg-[#ffe0e0] text-[#9b1c2a]",
};

function AgentGrid({ rows, busy, error, toggle }: { rows: HookStatus[]; busy: AgentId | null; error: string | null; toggle: (r: HookStatus) => void }) {
  const [tests, setTests] = useState<Partial<Record<AgentId, "busy" | "ok" | string>>>({});
  const test = (agent: AgentId) => {
    setTests((t) => ({ ...t, [agent]: "busy" }));
    invoke("hooks_test", { agent })
      .then(() => setTests((t) => ({ ...t, [agent]: "ok" })))
      .catch((e: unknown) => setTests((t) => ({ ...t, [agent]: friendly(e) })));
  };
  if (rows.length === 0) {
    return (
      <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-[148px] animate-pulse rounded-[18px] bg-surface-2" />
        ))}
      </div>
    );
  }
  return (
    <div>
      <ul className="grid grid-cols-1 gap-3 @2xl:grid-cols-2">
        {rows.map((r) => {
          const b = badgeFor(r);
          const t = tests[r.agent];
          return (
            <li key={r.agent} className="glass-card flex flex-col gap-3 p-4">
              <div className="flex items-start gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-surface-2" aria-hidden>
                  <AgentMark agent={r.agent} size={22} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[0.98rem] font-extrabold">{AGENT_LABEL[r.agent]}</p>
                  <p className="text-[0.76rem] text-muted">{AGENT_HINT[r.agent]}</p>
                </div>
                <Switch on={r.installed} label={`Connect ${AGENT_LABEL[r.agent]}`} disabled={!r.available || busy === r.agent} onChange={() => toggle(r)} />
              </div>
              <span className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.74rem] font-bold ${TONE[b.tone]}`}>
                <span className={`h-1.5 w-1.5 rounded-full bg-current ${b.tone === "live" ? "animate-pulse" : ""}`} aria-hidden />
                {busy === r.agent ? (r.installed ? "Disconnecting…" : "Connecting…") : b.label}
              </span>
              {r.error && <p className="text-[0.78rem] text-[#9b1c2a]">{r.error}</p>}
              {r.installed && r.lastSignal === 0 && !r.error && (
                <p className="flex gap-1.5 text-[0.78rem] leading-snug text-muted">
                  <RotateCcw size={14} className="mt-0.5 shrink-0" aria-hidden />
                  Restart any open {AGENT_LABEL[r.agent]} sessions. Agents read hooks when a session starts.
                </p>
              )}
              {!r.available && <p className="text-[0.78rem] leading-snug text-muted">Install {AGENT_LABEL[r.agent]} on this PC, then come back to connect it.</p>}
              {r.installed && (
                <div className="mt-auto flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={t === "busy"}
                    onClick={() => test(r.agent)}
                    className="btn-ghost flex h-9 items-center gap-1.5 rounded-[11px] px-3 text-[0.8rem] font-bold disabled:opacity-60"
                  >
                    {t === "busy" ? <LoaderCircle size={14} className="animate-spin" aria-hidden /> : <Zap size={14} aria-hidden />}
                    {t === "busy" ? "Testing…" : "Test connection"}
                  </button>
                  <span role="status" className="text-[0.78rem] font-semibold">
                    {t === "ok" && (
                      <span className="flex items-center gap-1 text-[#17663a]">
                        <CircleCheck size={14} aria-hidden /> Working. Cloudy hears {AGENT_LABEL[r.agent]}.
                      </span>
                    )}
                    {t && t !== "ok" && t !== "busy" && (
                      <span className="flex items-center gap-1 text-[#9b1c2a]">
                        <TriangleAlert size={14} aria-hidden /> {t}
                      </span>
                    )}
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="mt-3 text-[0.8rem] text-[#c2253a]">
          {error}
        </p>
      )}
      <details className="group mt-4 rounded-[14px] bg-surface-2 px-4 py-3 text-[0.82rem]">
        <summary className="flex cursor-pointer list-none items-center gap-2 font-bold">
          <Info size={15} className="text-accent" aria-hidden /> What Cloudy can see
        </summary>
        <ul className="mt-2 list-disc space-y-1 ps-5 leading-snug text-muted">
          <li>Session started or ended, a prompt was sent, a tool is running, the agent needs you, the turn finished.</li>
          <li>The project folder's name and the tool's name (for example "Edit"), so the island can say what's happening.</li>
          <li>Never your prompts, replies, file contents or code. Everything stays on this PC.</li>
          <li>Turning a switch off removes only Cloudy's entry and restores your original config file.</li>
        </ul>
      </details>
    </div>
  );
}
