import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type WheelEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ArrowLeft, Check, ListChecks, Pin, Plus, Search, Trash2, Type } from "lucide-react";
import { isTauri } from "../lib/agents";
import { ago } from "../lib/time";

interface CheckItem {
  text: string;
  done: boolean;
}

interface Note {
  id: number;
  title: string;
  body: string;
  checklist: CheckItem[];
  pinned: boolean;
  updatedAt: number;
}

interface Draft {
  id: number | null;
  title: string;
  body: string;
  checklist: CheckItem[];
  pinned: boolean;
  mode: "list" | "text";
}

function useNotes(query: string) {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const reload = useCallback(() => {
    if (!isTauri()) return;
    invoke<Note[]>("notes_list", { query: query || null })
      .then(setNotes)
      .catch(() => setNotes([]));
  }, [query]);
  useEffect(() => {
    reload();
    if (!isTauri()) return;
    const un = listen("notes://changed", reload);
    return () => {
      void un.then((f) => f());
    };
  }, [reload]);
  return { notes, reload };
}

export function NotesPage() {
  const [query, setQuery] = useState("");
  const { notes } = useNotes(query);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [undoId, setUndoId] = useState<number | null>(null);

  useEffect(() => {
    if (undoId === null) return;
    const t = window.setTimeout(() => setUndoId(null), 5000);
    return () => window.clearTimeout(t);
  }, [undoId]);

  if (draft) {
    return (
      <Editor
        initial={draft}
        onClose={() => setDraft(null)}
        onDeleted={(id) => {
          setDraft(null);
          setUndoId(id);
        }}
      />
    );
  }

  const quickToggle = (n: Note, i: number) => {
    const checklist = n.checklist.map((c, j) => (j === i ? { ...c, done: !c.done } : c));
    void invoke("notes_save", { note: { ...n, checklist } }).catch(() => undefined);
  };

  const scrollSideways = (e: WheelEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollWidth <= el.clientWidth) return;
    e.stopPropagation();
    el.scrollLeft += e.deltaY;
  };

  return (
    <div className="flex h-full flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <label className="flex h-8 flex-1 items-center gap-2 rounded-[10px] bg-white/10 px-3 text-[0.82rem]">
          <Search size={14} className="text-[var(--island-muted)]" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            aria-label="Search notes"
            className="min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-[var(--island-muted)]"
          />
        </label>
        <button
          type="button"
          aria-label="New note"
          onClick={() => setDraft({ id: null, title: "", body: "", checklist: [{ text: "", done: false }], pinned: false, mode: "list" })}
          className="grid h-8 w-8 place-items-center rounded-full text-white transition-[background-color,transform] hover:bg-white/10 active:scale-90"
        >
          <Plus size={18} aria-hidden />
        </button>
      </div>

      {undoId !== null && (
        <div role="status" className="flex items-center justify-between rounded-[10px] bg-white/10 px-3 py-1.5 text-[0.78rem]">
          Note deleted
          <button
            type="button"
            className="font-bold text-white underline-offset-2 hover:underline"
            onClick={() => {
              void invoke("notes_delete", { id: undoId, undo: true });
              setUndoId(null);
            }}
          >
            Undo
          </button>
        </div>
      )}

      {notes === null ? (
        <div className="flex gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[86px] w-[128px] animate-pulse rounded-[12px] bg-white/[0.07]" />
          ))}
        </div>
      ) : notes.length === 0 ? (
        <p className="text-[0.82rem] text-[var(--island-muted)]">
          {query ? "No notes match that search." : "No notes yet. Tap + to jot something down."}
        </p>
      ) : (
        <div className="flex min-h-0 flex-1 gap-2 overflow-x-auto pb-1" onWheel={scrollSideways}>
          {notes.map((n) => {
            const done = n.checklist.filter((c) => c.done).length;
            const total = n.checklist.filter((c) => c.text.trim()).length;
            return (
              <article
                key={n.id}
                className="flex w-[132px] shrink-0 cursor-pointer flex-col rounded-[12px] bg-white/[0.07] p-2.5 transition-colors hover:bg-white/[0.11]"
                onClick={() =>
                  setDraft({
                    id: n.id,
                    title: n.title,
                    body: n.body,
                    checklist: n.checklist.length ? n.checklist : [{ text: "", done: false }],
                    pinned: n.pinned,
                    mode: n.checklist.some((c) => c.text.trim()) || !n.body ? "list" : "text",
                  })
                }
              >
                <header className="flex items-start gap-1">
                  <h4 className="min-w-0 flex-1 truncate text-[0.8rem] font-bold">{n.title || "Untitled"}</h4>
                  {n.pinned && <Pin size={11} className="mt-0.5 shrink-0 fill-white" aria-label="Pinned" />}
                </header>
                <div className="mt-1 min-h-0 flex-1 overflow-hidden text-[0.72rem] leading-snug text-[var(--island-muted)]">
                  {total > 0 ? (
                    n.checklist
                      .filter((c) => c.text.trim())
                      .slice(0, 3)
                      .map((c, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            quickToggle(n, n.checklist.indexOf(c));
                          }}
                          className="flex w-full items-center gap-1.5 text-left"
                        >
                          <span className={`grid h-3 w-3 shrink-0 place-items-center rounded-[3px] border ${c.done ? "border-white bg-white text-black" : "border-white/40"}`}>
                            {c.done && <Check size={9} strokeWidth={4} aria-hidden />}
                          </span>
                          <span className={`truncate ${c.done ? "line-through opacity-60" : ""}`}>{c.text}</span>
                        </button>
                      ))
                  ) : (
                    <p className="line-clamp-3">{n.body}</p>
                  )}
                </div>
                <footer className="mt-1.5 flex items-center gap-1.5 text-[0.64rem] text-[var(--island-muted)]">
                  {total > 0 && (
                    <span className="h-1 w-8 overflow-hidden rounded-full bg-white/15">
                      <span className="block h-full bg-white" style={{ width: `${(done / total) * 100}%` }} />
                    </span>
                  )}
                  {ago(n.updatedAt)}
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Editor({ initial, onClose, onDeleted }: { initial: Draft; onClose: () => void; onDeleted: (id: number) => void }) {
  const [d, setD] = useState<Draft>(initial);
  const [saved, setSaved] = useState(true);
  const idRef = useRef<number | null>(initial.id);
  const [noteId, setNoteId] = useState<number | null>(initial.id);
  const timer = useRef(0);
  const itemRefs = useRef<(HTMLInputElement | null)[]>([]);

  const persist = useCallback((next: Draft) => {
    const empty = !next.title.trim() && !next.body.trim() && !next.checklist.some((c) => c.text.trim());
    if (empty && idRef.current === null) return;
    void invoke<Note>("notes_save", {
      note: {
        id: idRef.current,
        title: next.title,
        body: next.mode === "text" ? next.body : "",
        checklist: next.mode === "list" ? next.checklist.filter((c, i, a) => c.text.trim() || i < a.length - 1) : [],
        pinned: next.pinned,
      },
    })
      .then((n) => {
        idRef.current = n.id;
        setNoteId(n.id);
        setSaved(true);
      })
      .catch(() => setSaved(false));
  }, []);

  // Autosave shortly after every change, and once more on close.
  const update = (patch: Partial<Draft>) => {
    setD((prev) => {
      const next = { ...prev, ...patch };
      setSaved(false);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => persist(next), 400);
      return next;
    });
  };

  const close = () => {
    window.clearTimeout(timer.current);
    persist(d);
    onClose();
  };

  const onItemKey = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const checklist = [...d.checklist];
      checklist.splice(i + 1, 0, { text: "", done: false });
      update({ checklist });
      requestAnimationFrame(() => itemRefs.current[i + 1]?.focus());
    } else if (e.key === "Backspace" && !d.checklist[i]?.text && d.checklist.length > 1) {
      e.preventDefault();
      update({ checklist: d.checklist.filter((_, j) => j !== i) });
      requestAnimationFrame(() => itemRefs.current[Math.max(0, i - 1)]?.focus());
    }
  };

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <IconBtn label="Back to notes" onClick={close}>
          <ArrowLeft size={16} aria-hidden />
        </IconBtn>
        <input
          autoFocus={initial.id === null}
          value={d.title}
          onChange={(e) => update({ title: e.target.value })}
          placeholder="Title"
          aria-label="Note title"
          maxLength={120}
          className="min-w-0 flex-1 bg-transparent text-[0.95rem] font-bold text-white outline-none placeholder:text-white/35"
        />
        <span className="text-[0.66rem] text-[var(--island-muted)]" aria-live="polite">
          {saved ? "Saved" : "Saving…"}
        </span>
        <IconBtn label={d.mode === "list" ? "Switch to text" : "Switch to checklist"} onClick={() => update({ mode: d.mode === "list" ? "text" : "list" })}>
          {d.mode === "list" ? <Type size={15} aria-hidden /> : <ListChecks size={15} aria-hidden />}
        </IconBtn>
        <IconBtn label={d.pinned ? "Unpin" : "Pin"} onClick={() => update({ pinned: !d.pinned })}>
          <Pin size={15} className={d.pinned ? "fill-white" : ""} aria-hidden />
        </IconBtn>
        {noteId !== null && (
          <IconBtn
            label="Delete note"
            onClick={() => {
              const id = idRef.current;
              window.clearTimeout(timer.current);
              if (id !== null) void invoke("notes_delete", { id }).then(() => onDeleted(id));
            }}
          >
            <Trash2 size={15} aria-hidden />
          </IconBtn>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pr-1" onWheel={(e) => e.stopPropagation()}>
        {d.mode === "text" ? (
          <textarea
            value={d.body}
            onChange={(e) => update({ body: e.target.value })}
            placeholder="Write something"
            aria-label="Note text"
            className="h-full min-h-[70px] w-full resize-none bg-transparent text-[0.82rem] leading-relaxed text-white outline-none placeholder:text-white/35"
          />
        ) : (
          <ul className="flex flex-col gap-1">
            {d.checklist.map((c, i) => (
              <li key={i} className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label={c.done ? "Mark not done" : "Mark done"}
                  onClick={() => update({ checklist: d.checklist.map((x, j) => (j === i ? { ...x, done: !x.done } : x)) })}
                  className={`grid h-4 w-4 shrink-0 place-items-center rounded-[4px] border transition-colors ${c.done ? "border-white bg-white text-black" : "border-white/40 hover:border-white"}`}
                >
                  {c.done && <Check size={11} strokeWidth={4} aria-hidden />}
                </button>
                <input
                  ref={(el) => {
                    itemRefs.current[i] = el;
                  }}
                  value={c.text}
                  onChange={(e) => update({ checklist: d.checklist.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })}
                  onKeyDown={onItemKey(i)}
                  placeholder="List item"
                  aria-label={`Item ${i + 1}`}
                  className={`min-w-0 flex-1 bg-transparent text-[0.82rem] outline-none placeholder:text-white/30 ${c.done ? "text-white/50 line-through" : "text-white"}`}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function IconBtn({ children, label, onClick }: { children: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white transition-[background-color,transform] hover:bg-white/10 active:scale-90"
    >
      {children}
    </button>
  );
}
