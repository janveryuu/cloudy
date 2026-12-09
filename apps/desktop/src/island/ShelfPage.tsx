import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FolderOpen, Inbox, X } from "lucide-react";
import { useIcon } from "../dock/useDock";
import { isTauri } from "../lib/agents";
import { friendly } from "../lib/errors";

export interface ShelfItem {
  path: string;
  name: string;
  /** UTC ms */
  addedAt: number;
}

const KEY = "cloudy.island.shelf";
const MAX = 24;

function load(): ShelfItem[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v)
      ? v.filter((i): i is ShelfItem => typeof i?.path === "string" && typeof i?.name === "string" && typeof i?.addedAt === "number").slice(0, MAX)
      : [];
  } catch {
    return [];
  }
}

function save(items: ShelfItem[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
  } catch {
    // non-fatal: the shelf just won't survive a restart
  }
}

const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

/** Newest first, no duplicates, at most MAX (the oldest fall off). */
export function addToShelf(items: ShelfItem[], paths: string[], now: number): ShelfItem[] {
  const fresh = paths.filter((p) => p.trim()).map((path) => ({ path, name: baseName(path), addedAt: now }));
  const seen = new Set(fresh.map((f) => f.path.toLowerCase()));
  return [...fresh, ...items.filter((i) => !seen.has(i.path.toLowerCase()))].slice(0, MAX);
}

/** Paths only; the files themselves are never copied or moved. */
export function useShelf() {
  const [items, setItems] = useState<ShelfItem[]>(load);
  const update = useCallback((next: (cur: ShelfItem[]) => ShelfItem[]) => {
    setItems((cur) => {
      const v = next(cur);
      save(v);
      return v;
    });
  }, []);
  const add = useCallback((paths: string[]) => update((cur) => addToShelf(cur, paths, Date.now())), [update]);
  const remove = useCallback((path: string) => update((cur) => cur.filter((i) => i.path !== path)), [update]);
  const clear = useCallback(() => update(() => []), [update]);
  // Forget files that were moved or deleted since they were dropped.
  const prune = useCallback(() => {
    if (!isTauri()) return;
    const paths = load().map((i) => i.path);
    if (!paths.length) return;
    void invoke<boolean[]>("shelf_check", { paths })
      .then((ok) => update((cur) => cur.filter((i) => ok[paths.indexOf(i.path)] !== false)))
      .catch(() => undefined);
  }, [update]);
  return { items, add, remove, clear, prune };
}

export function ShelfPage({ shelf, dropping }: { shelf: ReturnType<typeof useShelf>; dropping: boolean }) {
  const { items, remove, clear, prune } = shelf;
  const [error, setError] = useState<string | null>(null);
  useEffect(prune, [prune]);

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center justify-between text-[0.78rem] text-[var(--island-muted)]">
        <span>{items.length ? "Drag a file out to use it anywhere" : "Shelf"}</span>
        {items.length > 1 && (
          <span className="flex items-center gap-1">
            <button
              type="button"
              onPointerDown={(e) => dragOut(e, items.map((i) => i.path), setError)}
              className="rounded-full px-2.5 py-0.5 font-semibold text-fg transition-colors hover:bg-fg/10 active:scale-95"
              title="Drag every file out at once"
            >
              Drag all
            </button>
            <button type="button" onClick={clear} className="rounded-full px-2.5 py-0.5 transition-colors hover:bg-fg/10 hover:text-fg active:scale-95">
              Clear
            </button>
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="text-[0.74rem] text-[#ff6b7a]">
          {error}
        </p>
      )}
      <div
        data-no-drag
        className={`flex min-h-0 flex-1 gap-2 overflow-x-auto rounded-[14px] pb-1 transition-[background-color,box-shadow] duration-200 ${
          dropping ? "bg-[color-mix(in_srgb,var(--island-accent)_16%,transparent)] shadow-[inset_0_0_0_1.5px_var(--island-accent)]" : ""
        }`}
        onWheel={(e) => {
          e.stopPropagation();
          e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {items.length === 0 ? (
          <div className="grid flex-1 place-items-center rounded-[14px] border border-dashed border-fg/20 text-center text-[0.8rem] text-[var(--island-muted)]">
            <span className="flex flex-col items-center gap-1.5">
              <Inbox size={20} aria-hidden />
              {dropping ? "Let go to keep it here" : "Drop files here to keep them handy"}
            </span>
          </div>
        ) : (
          items.map((i) => <Tile key={i.path} item={i} onRemove={() => remove(i.path)} onError={setError} />)
        )}
      </div>
    </div>
  );
}

function dragOut(e: ReactPointerEvent, paths: string[], onError: (m: string | null) => void) {
  if (e.button !== 0) return;
  const start = { x: e.clientX, y: e.clientY };
  const el = e.currentTarget as HTMLElement;
  const move = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return;
    stop();
    onError(null);
    void invoke("shelf_drag_out", { paths }).catch((err: unknown) => onError(friendly(err)));
  };
  const stop = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", stop);
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", stop);
}

function Tile({ item, onRemove, onError }: { item: ShelfItem; onRemove: () => void; onError: (m: string | null) => void }) {
  const icon = useIcon(item.path);
  const busy = useRef(false);
  const run = (cmd: "shelf_open" | "shelf_reveal") => {
    if (busy.current) return;
    busy.current = true;
    onError(null);
    void invoke(cmd, { path: item.path })
      .catch((err: unknown) => onError(friendly(err)))
      .finally(() => (busy.current = false));
  };
  return (
    <div
      role="button"
      tabIndex={0}
      title={`${item.name}\nDrag out to use it · double-click to open`}
      aria-label={`${item.name}. Drag out to use it, or press Enter to open.`}
      onPointerDown={(e) => dragOut(e, [item.path], onError)}
      onDoubleClick={() => run("shelf_open")}
      onKeyDown={(e) => {
        if (e.key === "Enter") run("shelf_open");
        if (e.key === "Delete" || e.key === "Backspace") onRemove();
      }}
      className="group relative flex w-[84px] shrink-0 cursor-grab flex-col items-center gap-1 rounded-[12px] bg-fg/[0.07] px-1.5 pb-1.5 pt-2.5 transition-colors hover:bg-fg/[0.12] active:cursor-grabbing"
    >
      {icon ? (
        <img src={icon} alt="" className="h-9 w-9 object-contain" draggable={false} />
      ) : (
        <span className="h-9 w-9 animate-pulse rounded-[8px] bg-fg/10" aria-hidden />
      )}
      <span className="w-full truncate text-center text-[0.66rem] font-medium">{item.name}</span>
      <span className="absolute right-1 top-1 flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        <button
          type="button"
          aria-label={`Show ${item.name} in its folder`}
          title="Show in folder"
          onClick={() => run("shelf_reveal")}
          className="grid h-5 w-5 place-items-center rounded-full bg-[var(--island-solid)] text-fg hover:bg-fg/25"
        >
          <FolderOpen size={11} aria-hidden />
        </button>
        <button
          type="button"
          aria-label={`Remove ${item.name} from the shelf`}
          title="Remove from shelf"
          onClick={onRemove}
          className="grid h-5 w-5 place-items-center rounded-full bg-[var(--island-solid)] text-fg hover:bg-fg/25"
        >
          <X size={11} aria-hidden />
        </button>
      </span>
    </div>
  );
}
