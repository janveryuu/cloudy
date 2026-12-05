import { useCallback, useEffect, useState, type ReactNode, type WheelEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Check, Link2, Pause, Pin, Play, Search, Trash2, Type, X } from "lucide-react";
import { isTauri } from "../lib/agents";
import { ago } from "../lib/time";
import { friendly } from "../lib/errors";

interface Clip {
  id: number;
  kind: "text" | "link" | "image";
  text: string | null;
  thumb: string | null;
  pinned: boolean;
  createdAt: number;
}

export function ClipboardPage() {
  const [query, setQuery] = useState("");
  const [clips, setClips] = useState<Clip[] | null>(null);
  const [paused, setPaused] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    if (!isTauri()) return;
    invoke<Clip[]>("clipboard_list", { query: query || null })
      .then(setClips)
      .catch(() => setClips([]));
  }, [query]);

  useEffect(() => {
    reload();
    if (!isTauri()) return;
    void invoke<boolean>("clipboard_paused").then(setPaused).catch(() => undefined);
    const un = listen("clipboard://changed", reload);
    return () => {
      void un.then((f) => f());
    };
  }, [reload]);

  useEffect(() => {
    if (copied === null) return;
    const t = window.setTimeout(() => setCopied(null), 1400);
    return () => window.clearTimeout(t);
  }, [copied]);

  const copy = (id: number) => {
    setError(null);
    invoke("clipboard_copy", { id })
      .then(() => setCopied(id))
      .catch((e: unknown) => setError(friendly(e)));
  };

  const scrollSideways = (e: WheelEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollWidth <= el.clientWidth) return;
    e.stopPropagation();
    el.scrollLeft += e.deltaY;
  };

  return (
    <div className="flex h-full flex-col gap-2.5">
      <div className="flex items-center gap-1.5">
        <label className="flex h-8 flex-1 items-center gap-2 rounded-[10px] bg-white/10 px-3 text-[0.82rem]">
          <Search size={14} className="text-[var(--island-muted)]" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            aria-label="Search clipboard history"
            className="min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-[var(--island-muted)]"
          />
        </label>
        <Btn
          label={paused ? "Resume saving copies" : "Pause saving copies"}
          onClick={() => void invoke<boolean>("clipboard_set_paused", { paused: !paused }).then(setPaused)}
          active={paused}
        >
          {paused ? <Play size={15} fill="currentColor" aria-hidden /> : <Pause size={15} fill="currentColor" aria-hidden />}
        </Btn>
        {confirmClear ? (
          <button
            type="button"
            onClick={() => {
              setConfirmClear(false);
              void invoke("clipboard_clear");
            }}
            className="h-7 rounded-full bg-[#ff4d5e] px-3 text-[0.72rem] font-bold text-white"
          >
            Clear all?
          </button>
        ) : (
          <Btn label="Clear history (keeps pinned)" onClick={() => setConfirmClear(true)}>
            <Trash2 size={15} aria-hidden />
          </Btn>
        )}
      </div>

      {paused && <p className="text-[0.74rem] text-[#ffb35c]">Paused. New copies aren't being saved.</p>}
      {error && <p role="alert" className="text-[0.74rem] text-[#ff6b7a]">{error}</p>}

      {clips === null ? (
        <div className="flex gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[84px] w-[128px] animate-pulse rounded-[12px] bg-white/[0.07]" />
          ))}
        </div>
      ) : clips.length === 0 ? (
        <p className="text-[0.82rem] text-[var(--island-muted)]">
          {query ? "Nothing matches that search." : "Things you copy will show up here. Password managers are skipped."}
        </p>
      ) : (
        <div className="flex min-h-0 flex-1 gap-2 overflow-x-auto pb-1" onWheel={scrollSideways}>
          {clips.map((c) => (
            <div
              key={c.id}
              className="group relative flex w-[132px] shrink-0 flex-col overflow-hidden rounded-[12px] bg-white/[0.07] text-left transition-colors hover:bg-white/[0.11]"
            >
              <button
                type="button"
                onClick={() => copy(c.id)}
                aria-label={c.kind === "image" ? "Copy image" : `Copy: ${(c.text ?? "").slice(0, 60)}`}
                className="flex min-h-0 flex-1 flex-col p-2.5 text-left"
              >
                {c.kind === "image" && c.thumb ? (
                  <img src={c.thumb} alt="" className="h-[52px] w-full rounded-[8px] object-cover" draggable={false} />
                ) : (
                  <p className="line-clamp-3 break-words text-[0.74rem] leading-snug text-white">{c.text}</p>
                )}
                <span className="mt-auto flex items-center gap-1 pt-1 text-[0.64rem] text-[var(--island-muted)]">
                  {c.kind === "link" ? <Link2 size={11} aria-hidden /> : c.kind === "text" ? <Type size={11} aria-hidden /> : null}
                  {ago(c.createdAt)}
                </span>
              </button>
              <div className="absolute right-1 top-1 flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                <MiniBtn label={c.pinned ? "Unpin" : "Pin"} onClick={() => void invoke("clipboard_pin", { id: c.id, pinned: !c.pinned })}>
                  <Pin size={10} className={c.pinned ? "fill-white" : ""} aria-hidden />
                </MiniBtn>
                <MiniBtn label="Remove" onClick={() => void invoke("clipboard_delete", { id: c.id })}>
                  <X size={10} aria-hidden />
                </MiniBtn>
              </div>
              {c.pinned && <Pin size={10} className="absolute right-2 top-2 fill-white group-hover:hidden" aria-label="Pinned" />}
              {copied === c.id && (
                <div className="absolute inset-0 grid place-items-center bg-black/70 text-[0.76rem] font-bold" role="status">
                  <span className="flex items-center gap-1">
                    <Check size={14} strokeWidth={3} aria-hidden /> Copied
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Btn({ children, label, onClick, active }: { children: ReactNode; label: string; onClick: () => void; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`grid h-8 w-8 place-items-center rounded-full transition-[background-color,transform] hover:bg-white/10 active:scale-90 ${active ? "text-[#ffb35c]" : "text-white"}`}
    >
      {children}
    </button>
  );
}

function MiniBtn({ children, label, onClick }: { children: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="grid h-5 w-5 place-items-center rounded-full bg-black/70 text-white hover:bg-black"
    >
      {children}
    </button>
  );
}
