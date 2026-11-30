import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ShieldCheck } from "lucide-react";
import { AGENT_LABEL, isTauri, type AgentId, type HookStatus } from "../lib/agents";

// ----------------------------------------------------------------- agents

const AGENT_HINT: Record<AgentId, string> = {
  claude: "Claude Code CLI",
  codex: "Codex CLI and app",
  gemini: "Gemini CLI",
  antigravity: "Coming soon",
};

export function AgentsView() {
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
