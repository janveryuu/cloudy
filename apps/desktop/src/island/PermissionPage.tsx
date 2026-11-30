import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Check, SquareTerminal, X } from "lucide-react";
import { AgentMark } from "../components/AgentCards";
import { AGENT_LABEL, isTauri, type AgentId } from "../lib/agents";

export interface PermissionView {
  id: string;
  agent: AgentId;
  sessionId: string | null;
  project: string | null;
  tool: string | null;
  preview: string | null;
  createdAt: number;
  expiresAt: number;
}

/** Pending permission prompts from agent hooks. */
export function usePermissions(): PermissionView[] {
  const [list, setList] = useState<PermissionView[]>([]);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<PermissionView[]>("permission_list")
      .then((l) => alive && setList(l))
      .catch(() => undefined);
    const un = listen<PermissionView[]>("permission://changed", ({ payload }) => setList(payload));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);
  return list;
}

export function PermissionPage({ request, queued }: { request: PermissionView; queued: number }) {
  const [now, setNow] = useState(() => Date.now());
  const [sent, setSent] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const decide = (decision: "allow" | "deny" | "ask") => {
    setSent(decision);
    void invoke("permission_decide", { id: request.id, decision }).catch(() => setSent(null));
  };

  const left = Math.max(0, Math.round((request.expiresAt - now) / 1000));

  return (
    <div className="flex h-full flex-col justify-between pt-0.5">
      <div className="flex items-center gap-2">
        <AgentMark agent={request.agent} size={18} />
        <p className="min-w-0 flex-1 truncate text-[0.92rem] font-bold">
          {AGENT_LABEL[request.agent]} wants to use {request.tool ?? "a tool"}
        </p>
        <span className="text-[0.72rem] tabular-nums text-[var(--island-muted)]">
          {queued > 1 ? `${queued} waiting · ` : ""}
          {left}s
        </span>
      </div>
      <div className="rounded-[10px] bg-white/[0.08] px-3 py-2">
        <p className="line-clamp-2 break-all font-mono text-[0.78rem] leading-snug text-white">
          {request.preview ?? "No details provided."}
        </p>
        {request.project && <p className="mt-0.5 text-[0.68rem] text-[var(--island-muted)]">in {request.project}</p>}
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => decide("ask")}
          disabled={sent !== null}
          className="mr-auto flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[0.78rem] text-[var(--island-muted)] transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40"
        >
          <SquareTerminal size={14} aria-hidden /> Answer in terminal
        </button>
        <button
          type="button"
          onClick={() => decide("deny")}
          disabled={sent !== null}
          className="flex h-9 items-center gap-1.5 rounded-full border border-white/25 px-4 text-[0.84rem] font-bold text-white transition-[background-color,transform] hover:bg-white/10 active:scale-95 disabled:opacity-40"
        >
          <X size={15} strokeWidth={3} aria-hidden /> Deny
        </button>
        <button
          type="button"
          onClick={() => decide("allow")}
          disabled={sent !== null}
          className="flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-[0.84rem] font-bold text-black transition-transform active:scale-95 disabled:opacity-60"
        >
          <Check size={15} strokeWidth={3} aria-hidden /> {sent === "allow" ? "Allowed" : "Allow once"}
        </button>
      </div>
    </div>
  );
}
