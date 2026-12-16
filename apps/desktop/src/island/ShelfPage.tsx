import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { ArrowDownToLine, Check, Clock3, Copy, Share2, ExternalLink, File, FileArchive, Folder, FolderOpen, Inbox, Layers, LayoutGrid, Trash2, X } from "lucide-react";
import { isTauri } from "../lib/agents";
import { friendly } from "../lib/errors";
import { useThumbnail } from "./PopupViews";
import { useIcon } from "../dock/useDock";

const PICTURE = /\.(png|jpe?g|gif|webp|bmp|heic|avif|tiff?|mp4|mov|mkv|webm|pdf)$/i;

export interface ShelfItem {
  path: string;
  name: string;
  /** UTC ms */
  addedAt: number;
}

interface Info {
  exists: boolean;
  dir: boolean;
  size: number;
}

const KEY = "cloudy.island.shelf";
const MAX = 24;
const EXPIRE_MS: Record<string, number> = { "1d": 86_400_000, "7d": 7 * 86_400_000 };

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

/** Items still inside the keep-for window ("never", "1d", "7d"). */
export function unexpired(items: ShelfItem[], expire: string, now: number): ShelfItem[] {
  const ms = EXPIRE_MS[expire];
  return ms ? items.filter((i) => now - i.addedAt < ms) : items;
}

/** "PNG · 1.2 MB", "Folder" */
export function metaLine(name: string, info: Info | undefined): string {
  if (info?.dir) return "Folder";
  const ext = name.includes(".") ? name.split(".").pop()!.toUpperCase().slice(0, 5) : "File";
  if (!info) return ext;
  const s = info.size;
  const size = s < 1024 ? `${s} B` : s < 1048576 ? `${Math.round(s / 1024)} KB` : s < 1073741824 ? `${(s / 1048576).toFixed(1)} MB` : `${(s / 1073741824).toFixed(1)} GB`;
  return `${ext} · ${size}`;
}

/** "Let go to keep it here", "Let go to add 3 files". */
export function dropLabel(count: number): string {
  if (count > 1) return `Let go to add ${count} files`;
  return "Let go to keep it here";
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
  const remove = useCallback((paths: string[]) => update((cur) => cur.filter((i) => !paths.includes(i.path))), [update]);
  const clear = useCallback(() => update(() => []), [update]);
  // Forget files that were moved or deleted since, and ones past the keep-for window.
  const prune = useCallback(
    (expire: string) => {
      update((cur) => unexpired(cur, expire, Date.now()));
      if (!isTauri()) return;
      const paths = load().map((i) => i.path);
      if (!paths.length) return;
      void invoke<boolean[]>("shelf_check", { paths })
        .then((ok) => update((cur) => cur.filter((i) => ok[paths.indexOf(i.path)] !== false)))
        .catch(() => undefined);
    },
    [update],
  );
  return { items, add, remove, clear, prune };
}

interface Props {
  shelf: ReturnType<typeof useShelf>;
  dropping: boolean;
  /** Files in the drag hovering over the island (0 = not known yet). */
  dropCount?: number;
  view: string;
  setView: (v: "grid" | "pile") => void;
  expire: string;
  setExpire: (v: "never" | "1d" | "7d") => void;
}

/**
 * The drop shelf: files wait here with their real pictures until you drag
 * them into any app. Select several (Ctrl / Shift, Ctrl+A), then open, show,
 * copy, zip or remove them together; drag a selection out in one go.
 */
export function ShelfPage({ shelf, dropping, dropCount = 0, view, setView, expire, setExpire }: Props) {
  const { items, add, remove, clear, prune } = shelf;
  const [selected, setSelected] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [info, setInfo] = useState<Record<string, Info>>({});
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => prune(expire), [prune, expire]);
  const key = items.map((i) => i.path).join("|");
  useEffect(() => {
    if (!isTauri() || !key) return;
    const paths = key.split("|");
    void invoke<Info[]>("shelf_info", { paths })
      .then((list) => setInfo(Object.fromEntries(paths.map((p, i) => [p, list[i]!]))))
      .catch(() => undefined);
  }, [key]);
  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 3200);
    return () => window.clearTimeout(t);
  }, [note]);

  const sel = useMemo(() => selected.filter((p) => items.some((i) => i.path === p)), [selected, items]);
  const targets = (path?: string) => (path && !sel.includes(path) ? [path] : sel.length ? sel : items.map((i) => i.path));

  const pick = (path: string, e: MouseEvent | KeyboardEvent) => {
    if (e.shiftKey && anchor) {
      const a = items.findIndex((i) => i.path === anchor);
      const b = items.findIndex((i) => i.path === path);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      setSelected(items.slice(lo, hi + 1).map((i) => i.path));
      return;
    }
    setAnchor(path);
    if (e.ctrlKey || e.metaKey) setSelected((s) => (s.includes(path) ? s.filter((p) => p !== path) : [...s, path]));
    else setSelected((s) => (s.length === 1 && s[0] === path ? [] : [path]));
  };

  const act = async (what: "open" | "reveal" | "copy" | "zip" | "remove" | "share", path?: string) => {
    const paths = targets(path);
    if (!paths.length || busy) return;
    setNote(null);
    try {
      if (what === "open") for (const p of paths.slice(0, 8)) await invoke("shelf_open", { path: p });
      if (what === "reveal") await invoke("shelf_reveal", { path: paths[0] });
      if (what === "share") await invoke("shelf_share", { paths });
      if (what === "copy") {
        await invoke("system_copy_files", { paths });
        setNote({ text: paths.length > 1 ? `Copied ${paths.length} files. Paste them anywhere.` : "Copied. Paste it anywhere." });
      }
      if (what === "zip") {
        setBusy(true);
        const out = await invoke<string>("shelf_zip", { paths });
        add([out]);
        setSelected([out]);
        setNote({ text: `Zipped into ${baseName(out)}` });
      }
      if (what === "remove") {
        remove(paths);
        setSelected([]);
      }
    } catch (e) {
      setNote({ text: friendly(e), bad: true });
    } finally {
      setBusy(false);
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelected(items.map((i) => i.path));
    } else if (e.key === "Delete" || e.key === "Backspace") void act("remove");
    else if (e.key === "Enter") void act("open");
    else if (e.key === " ") {
      e.preventDefault();
      setPreview((p) => (p ? null : (sel[0] ?? items[0]?.path ?? null)));
    } else if (e.key === "Escape") {
      setPreview(null);
      setSelected([]);
    }
  };

  return (
    <div className="relative flex h-full flex-col gap-1.5 outline-none" tabIndex={-1} onKeyDown={onKey} data-no-drag>
      <div className="flex items-center gap-1.5 text-[0.76rem]">
        <p className="min-w-0 flex-1 truncate font-bold">
          Shelf
          <span className="font-semibold text-[var(--island-muted)]">
            {items.length ? ` · ${items.length} ${items.length === 1 ? "item" : "items"}` : ""}
            {sel.length ? ` · ${sel.length} selected` : ""}
          </span>
        </p>
        <button
          type="button"
          onClick={() => setExpire(expire === "never" ? "1d" : expire === "1d" ? "7d" : "never")}
          title="How long files stay on the shelf"
          className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.66rem] font-bold text-[var(--island-muted)] outline-none transition-colors hover:bg-fg/10 hover:text-fg"
        >
          <Clock3 size={11} aria-hidden />
          {expire === "1d" ? "Keep 1 day" : expire === "7d" ? "Keep 7 days" : "Keep until cleared"}
        </button>
        <div className="flex rounded-full bg-fg/[0.08] p-0.5" role="radiogroup" aria-label="Shelf view">
          {(["grid", "pile"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={view === v}
              aria-label={v === "grid" ? "Grid" : "Pile"}
              title={v === "grid" ? "Grid" : "Pile"}
              onClick={() => setView(v)}
              className={`grid h-6 w-7 place-items-center rounded-full outline-none transition-colors ${view === v ? "bg-[var(--island-accent)] text-white" : "text-[var(--island-muted)] hover:text-fg"}`}
            >
              {v === "grid" ? <LayoutGrid size={12} aria-hidden /> : <Layers size={12} aria-hidden />}
            </button>
          ))}
        </div>
        {items.length > 0 && (
          <button type="button" onClick={clear} title="Clear the shelf" aria-label="Clear the shelf" className="grid h-6 w-6 place-items-center rounded-full text-[var(--island-muted)] outline-none hover:bg-fg/10 hover:text-fg">
            <Trash2 size={12} aria-hidden />
          </button>
        )}
      </div>

      <div
        className={`relative flex min-h-0 flex-1 rounded-[16px] transition-[background-color,box-shadow] duration-200 ${
          dropping ? "bg-[color-mix(in_srgb,var(--island-accent)_16%,transparent)] shadow-[inset_0_0_0_1.5px_var(--island-accent)]" : ""
        }`}
        onClick={(e) => e.target === e.currentTarget && setSelected([])}
      >
        <AnimatePresence>
          {dropping && items.length > 0 && (
            <motion.div
              key="drop-cover"
              className="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-[16px] bg-[color-mix(in_srgb,var(--island-solid)_72%,transparent)] text-[0.82rem] font-bold text-[var(--island-text)] backdrop-blur-[2px]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              role="status"
            >
              <span className="flex items-center gap-2">
                <motion.span animate={{ y: [0, 5, 0] }} transition={{ repeat: Infinity, duration: 0.9 }}>
                  <ArrowDownToLine size={18} className="text-[var(--island-accent)]" aria-hidden />
                </motion.span>
                {dropLabel(dropCount)}
              </span>
            </motion.div>
          )}
        </AnimatePresence>
        {items.length === 0 ? (
          <div className="grid flex-1 place-items-center rounded-[16px] border border-dashed border-fg/25 text-center text-[0.8rem] text-[var(--island-muted)]">
            <span className="flex flex-col items-center gap-1.5">
              <motion.span animate={dropping ? { y: [0, 6, 0] } : { y: 0 }} transition={{ repeat: dropping ? Infinity : 0, duration: 0.9 }}>
                {dropping ? <ArrowDownToLine size={22} className="text-[var(--island-accent)]" aria-hidden /> : <Inbox size={20} aria-hidden />}
              </motion.span>
              {dropping ? dropLabel(dropCount) : "Drag files here from File Explorer"}
              {!dropping && <span className="text-[0.68rem] opacity-80">They stay where they are; the shelf just remembers them.</span>}
            </span>
          </div>
        ) : view === "pile" ? (
          <Pile items={items} onDrag={(e) => dragOut(e, items.map((i) => i.path), setNote)} onOpenGrid={() => setView("grid")} />
        ) : (
          <div
            className="no-scrollbar flex min-w-0 flex-1 items-start gap-2 overflow-x-auto pb-0.5"
            onWheel={(e) => {
              e.stopPropagation();
              e.currentTarget.scrollLeft += e.deltaY;
            }}
          >
            <LayoutGroup>
              <AnimatePresence initial={false}>
                {items.map((i) => (
                  <Tile
                    key={i.path}
                    item={i}
                    info={info[i.path]}
                    selected={sel.includes(i.path)}
                    onPick={(e) => pick(i.path, e)}
                    onOpen={() => void act("open", i.path)}
                    onDrag={(e) => dragOut(e, targets(i.path), setNote)}
                    onRemove={() => void act("remove", i.path)}
                  />
                ))}
              </AnimatePresence>
            </LayoutGroup>
          </div>
        )}
        <AnimatePresence>{preview && <Preview path={preview} name={baseName(preview)} onClose={() => setPreview(null)} />}</AnimatePresence>
      </div>

      <AnimatePresence initial={false}>
        {(sel.length > 0 || note) && (
          <motion.div
            key={note ? "note" : "bar"}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ type: "spring", stiffness: 520, damping: 38 }}
            className="flex h-7 items-center gap-1"
          >
            {note ? (
              <p role={note.bad ? "alert" : "status"} className={`truncate text-[0.72rem] font-semibold ${note.bad ? "text-[#ff8a92]" : "text-[var(--island-muted)]"}`}>
                {note.text}
              </p>
            ) : (
              <>
                <Action label="Open" icon={<ExternalLink size={12} />} onClick={() => void act("open")} primary />
                <Action label="Show in folder" icon={<FolderOpen size={12} />} onClick={() => void act("reveal")} />
                <Action label="Copy" icon={<Copy size={12} />} onClick={() => void act("copy")} />
                <Action label="Share" icon={<Share2 size={12} />} onClick={() => void act("share")} />
                <Action label={busy ? "Zipping…" : "Zip"} icon={<FileArchive size={12} />} onClick={() => void act("zip")} />
                <Action label="Remove from shelf" icon={<X size={12} />} onClick={() => void act("remove")} />
                <span className="ms-auto text-[0.64rem] text-[var(--island-muted)]">Drag to use · Space to preview</span>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Action({ label, icon, onClick, primary }: { label: string; icon: React.ReactNode; onClick: () => void; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`flex h-7 items-center gap-1 rounded-full text-[0.68rem] font-bold outline-none transition-[background-color,transform] active:scale-95 focus-visible:shadow-[0_0_0_2px_var(--island-accent)] ${
        primary ? "bg-[var(--island-accent)] px-2.5 text-white" : "w-7 justify-center bg-fg/10 hover:bg-fg/[0.18]"
      }`}
    >
      {icon}
      {primary && label}
    </button>
  );
}

function Tile({
  item,
  info,
  selected,
  onPick,
  onOpen,
  onDrag,
  onRemove,
}: {
  item: ShelfItem;
  info: Info | undefined;
  selected: boolean;
  onPick: (e: MouseEvent | KeyboardEvent) => void;
  onOpen: () => void;
  onDrag: (e: ReactPointerEvent) => void;
  onRemove: () => void;
}) {
  // Pictures, videos and PDFs show themselves; everything else shows its real icon.
  const isPicture = PICTURE.test(item.name);
  const thumbPic = useThumbnail(isPicture ? item.path : "", 128);
  const icon = useIcon(isPicture ? "" : item.path);
  const thumb = isPicture ? thumbPic : icon;
  const picture = isPicture && !!thumbPic;
  return (
    <motion.div
      layout
      role="option"
      aria-selected={selected}
      tabIndex={0}
      title={`${item.name}\nDrag out to use it · double-click to open`}
      initial={{ opacity: 0, y: -22, scale: 0.7 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.6, transition: { duration: 0.15 } }}
      transition={{ type: "spring", stiffness: 460, damping: 26 }}
      onPointerDown={onDrag}
      onClick={onPick}
      onDoubleClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter") onOpen();
      }}
      className={`group relative flex w-[92px] shrink-0 cursor-grab flex-col items-center gap-1 rounded-[14px] px-1.5 pb-1.5 pt-2 outline-none transition-colors active:cursor-grabbing focus-visible:shadow-[0_0_0_2px_var(--island-accent)] ${
        selected ? "bg-[color-mix(in_srgb,var(--island-accent)_22%,transparent)] shadow-[inset_0_0_0_1.5px_var(--island-accent)]" : "bg-fg/[0.07] hover:bg-fg/[0.12]"
      }`}
    >
      <span className="relative grid h-[58px] w-[70px] place-items-center">
        {thumb === undefined ? (
          <span className="island-shimmer h-[52px] w-[52px] rounded-[10px]" />
        ) : picture ? (
          <img src={thumb!} alt="" draggable={false} className="h-[58px] w-[70px] rounded-[10px] object-cover shadow-[0_4px_12px_-4px_rgb(0_0_0/0.5)] ring-1 ring-fg/10" />
        ) : thumb ? (
          <img src={thumb} alt="" draggable={false} className="h-11 w-11 object-contain" />
        ) : info?.dir ? (
          <Folder size={34} className="text-[var(--island-muted)]" aria-hidden />
        ) : (
          <File size={30} className="text-[var(--island-muted)]" aria-hidden />
        )}
        {selected && (
          <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-[var(--island-accent)] text-white shadow">
            <Check size={10} strokeWidth={3.4} aria-hidden />
          </motion.span>
        )}
      </span>
      <span className="w-full truncate text-center text-[0.66rem] font-semibold leading-tight">{item.name}</span>
      <span className="w-full truncate text-center text-[0.56rem] leading-tight text-[var(--island-muted)]">{metaLine(item.name, info)}</span>
      <button
        type="button"
        aria-label={`Remove ${item.name} from the shelf`}
        title="Remove from shelf"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
        className="absolute left-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-[var(--island-solid)] text-fg opacity-0 shadow transition-opacity hover:bg-fg/25 focus-visible:opacity-100 group-hover:opacity-100"
      >
        <X size={10} aria-hidden />
      </button>
    </motion.div>
  );
}

/** A fanned stack of the newest few: drag it out whole, or fan it open into the grid. */
function Pile({ items, onDrag, onOpenGrid }: { items: ShelfItem[]; onDrag: (e: ReactPointerEvent) => void; onOpenGrid: () => void }) {
  const top = items.slice(0, 5);
  const [hover, setHover] = useState(false);
  return (
    <div className="flex flex-1 items-center gap-5 px-3">
      <motion.div
        className="relative h-[96px] w-[120px] shrink-0 cursor-grab active:cursor-grabbing"
        onHoverStart={() => setHover(true)}
        onHoverEnd={() => setHover(false)}
        onPointerDown={onDrag}
        onDoubleClick={onOpenGrid}
        title="Drag the whole pile out · double-click to see each"
      >
        {top
          .slice()
          .reverse()
          .map((it, ri) => {
            const i = top.length - 1 - ri;
            return (
              <motion.div
                key={it.path}
                className="absolute inset-0 m-auto h-[78px] w-[92px]"
                animate={{ rotate: hover ? (i - (top.length - 1) / 2) * 11 : (i - (top.length - 1) / 2) * 4, x: hover ? (i - (top.length - 1) / 2) * 16 : 0, y: hover ? Math.abs(i - (top.length - 1) / 2) * 4 : -i * 2 }}
                transition={{ type: "spring", stiffness: 380, damping: 24 }}
              >
                <PileCard item={it} />
              </motion.div>
            );
          })}
        <span className="absolute -right-2 -top-2 grid h-6 min-w-6 place-items-center rounded-full bg-[var(--island-accent)] px-1.5 text-[0.7rem] font-extrabold text-white shadow">{items.length}</span>
      </motion.div>
      <div className="min-w-0 text-[0.76rem]">
        <p className="font-bold">{items.length === 1 ? "1 file ready" : `${items.length} files ready`}</p>
        <p className="mt-0.5 text-[0.7rem] leading-snug text-[var(--island-muted)]">Drag the pile into any app to drop them all at once. Double-click it to pick one.</p>
      </div>
    </div>
  );
}

function PileCard({ item }: { item: ShelfItem }) {
  const thumb = useThumbnail(item.path, 128);
  return (
    <div className="grid h-full w-full place-items-center overflow-hidden rounded-[12px] bg-[var(--island-solid)] shadow-[0_6px_16px_-6px_rgb(0_0_0/0.6)] ring-1 ring-fg/15">
      {thumb ? <img src={thumb} alt="" draggable={false} className="h-full w-full object-cover" /> : <File size={26} className="text-[var(--island-muted)]" aria-hidden />}
    </div>
  );
}

/** A big look at one file (Space toggles it). */
function Preview({ path, name, onClose }: { path: string; name: string; onClose: () => void }) {
  const thumb = useThumbnail(path, 384);
  return (
    <motion.div
      className="absolute inset-0 z-10 flex items-center justify-center gap-4 rounded-[16px] bg-[var(--island-solid)]/95 p-2 backdrop-blur-md"
      initial={{ opacity: 0, scale: 0.94 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ type: "spring", stiffness: 480, damping: 34 }}
      onClick={onClose}
    >
      {thumb ? <img src={thumb} alt="" draggable={false} className="max-h-full max-w-[60%] rounded-[12px] object-contain shadow-lg" /> : <File size={48} className="text-[var(--island-muted)]" aria-hidden />}
      <div className="min-w-0">
        <p className="truncate text-[0.86rem] font-bold">{name}</p>
        <p className="text-[0.7rem] text-[var(--island-muted)]">Space or click to close</p>
      </div>
    </motion.div>
  );
}

function dragOut(e: ReactPointerEvent, paths: string[], onError: (m: { text: string; bad?: boolean } | null) => void) {
  if (e.button !== 0) return;
  const start = { x: e.clientX, y: e.clientY };
  const el = e.currentTarget as HTMLElement;
  const move = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return;
    stop();
    void invoke("shelf_drag_out", { paths }).catch((err: unknown) => onError({ text: friendly(err), bad: true }));
  };
  const stop = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", stop);
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", stop);
}
