import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Bug, Check, ChevronDown, Copy, ExternalLink, LoaderCircle, Search } from "lucide-react";
import { searchFaq, type FaqTarget } from "../lib/faq";
import { isTauri } from "../lib/agents";
import { holdOpen } from "../lib/menuHold";

/** Searchable FAQ and a privacy-first bug report. */
export function HelpView({ go }: { go: (view: FaqTarget) => void }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [crash, setCrash] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const items = searchFaq(query);

  useEffect(() => {
    if (!isTauri()) return;
    void invoke<string | null>("diagnostics_take_crash")
      .then((c) => {
        if (c) {
          setCrash(c);
          setReporting(true);
        }
      })
      .catch(() => undefined);
  }, []);

  return (
    <div className="flex flex-col gap-1.5 px-1">
      {crash && (
        <p role="status" className="rounded-[12px] bg-accent-soft px-3 py-2 text-[0.76rem] leading-snug">
          Cloudy closed unexpectedly last time. Sorry about that. Sending a report below helps us fix it.
        </p>
      )}

      <label className="flex h-9 items-center gap-2 rounded-[10px] bg-surface-2 px-2.5 focus-within:ring-2 focus-within:ring-[var(--ring)]">
        <Search size={15} className="text-muted" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search help"
          aria-label="Search help"
          className="min-w-0 flex-1 bg-transparent text-[0.84rem] outline-none placeholder:text-muted"
        />
      </label>

      <ul className="flex flex-col gap-1">
        {items.map((f) => {
          const isOpen = open === f.q;
          return (
            <li key={f.q} className="rounded-[10px] bg-surface-2">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : f.q)}
                className="flex w-full items-start gap-2 px-3 py-2.5 text-left text-[0.82rem] font-semibold"
              >
                <span className="flex-1">{f.q}</span>
                <ChevronDown size={15} className={`mt-0.5 shrink-0 text-muted transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden />
              </button>
              {isOpen && (
                <div className="px-3 pb-2.5">
                  <p className="text-[0.76rem] leading-relaxed text-muted">{f.a}</p>
                  {f.show && (
                    <button
                      type="button"
                      onClick={() => go(f.show!.view)}
                      className="mt-1.5 rounded-[8px] bg-surface px-2.5 py-1 text-[0.74rem] font-bold text-accent hover:bg-accent-soft active:scale-[0.98]"
                    >
                      Show me: {f.show.label}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
        {items.length === 0 && <li className="px-3 py-3 text-[0.78rem] text-muted">No answers match. Try other words, or send a bug report below.</li>}
      </ul>

      {reporting ? (
        <BugReport onClose={() => setReporting(false)} />
      ) : (
        <button
          type="button"
          onClick={() => setReporting(true)}
          className="mt-1 flex h-10 items-center gap-2.5 rounded-[12px] border border-line px-3 text-[0.84rem] font-semibold hover:bg-surface-2 active:scale-[0.985]"
        >
          <Bug size={16} className="text-muted" aria-hidden />
          Report a problem
        </button>
      )}
    </div>
  );
}

function BugReport({ onClose }: { onClose: () => void }) {
  const [what, setWhat] = useState("");
  const [report, setReport] = useState<string | null>(null);
  const [canFile, setCanFile] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    void invoke<string>("diagnostics_report").then(setReport).catch(() => setReport(""));
    void invoke<boolean>("diagnostics_can_file_issue").then(setCanFile).catch(() => undefined);
  }, []);

  const full = () => `What happened:\n${what.trim()}\n\n${report ?? ""}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(full());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy. Select the text and copy it by hand.");
    }
  };

  const file = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await holdOpen(() => invoke("diagnostics_file_issue", { what: what.trim(), report: report ?? "" }));
    } catch (e) {
      setError(typeof e === "string" ? e : "Couldn't open your browser.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-1 rounded-[12px] border border-line bg-surface-2 p-3">
      <p className="text-[0.84rem] font-bold">Report a problem</p>
      <textarea
        value={what}
        onChange={(e) => setWhat(e.target.value)}
        rows={3}
        maxLength={1500}
        placeholder="What happened, and what did you expect?"
        aria-label="What happened"
        className="mt-1.5 w-full resize-none rounded-[8px] border border-line bg-surface px-2 py-1.5 text-[0.8rem] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
      />
      <p className="mt-1.5 text-[0.7rem] leading-snug text-muted">
        This is everything that gets shared. Your name, folders and keys are removed. Nothing is sent until you choose to.
      </p>
      {report === null ? (
        <div className="mt-1.5 h-24 animate-pulse rounded-[8px] bg-surface" aria-label="Preparing report" />
      ) : (
        <pre className="mt-1.5 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-[8px] bg-surface p-2 font-mono text-[0.62rem] leading-snug text-muted">{report}</pre>
      )}
      {error && (
        <p role="alert" className="mt-1.5 text-[0.74rem] text-accent">
          {error}
        </p>
      )}
      <div className="mt-2 flex gap-1.5">
        <button type="button" onClick={onClose} className="h-8 rounded-[8px] px-2.5 text-[0.76rem] font-semibold hover:bg-surface active:scale-[0.98]">
          Cancel
        </button>
        <button
          type="button"
          disabled={report === null}
          onClick={() => void copy()}
          className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-surface text-[0.76rem] font-bold hover:bg-accent-soft active:scale-[0.98] disabled:opacity-50"
        >
          {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
          {copied ? "Copied" : "Copy"}
        </button>
        {canFile && (
          <button
            type="button"
            disabled={report === null || busy || what.trim().length < 3}
            onClick={() => void file()}
            className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-accent text-[0.76rem] font-bold text-on-accent active:scale-[0.98] disabled:opacity-50"
          >
            {busy ? <LoaderCircle size={13} className="animate-spin" aria-hidden /> : <ExternalLink size={13} aria-hidden />}
            Send on GitHub
          </button>
        )}
      </div>
    </div>
  );
}
