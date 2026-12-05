import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, Download, LoaderCircle, Upload } from "lucide-react";
import { formatLocalDate } from "../lib/time";
import { holdOpen } from "../lib/menuHold";
import { AccountSection } from "./AccountSection";
import { SyncSection } from "./SyncSection";
import { PrivacySection } from "./PrivacySection";

interface Preview {
  createdAt: number;
  xpTotal: number;
  coins: number;
  items: number;
  farmXp: number;
  notes: number;
}

type Busy = "export" | "pick" | "restore" | null;

/** Backup and restore of game, wardrobe, farm, settings and notes. */
export function DataView() {
  const [busy, setBusy] = useState<Busy>(null);
  const [saved, setSaved] = useState(false);
  const [picked, setPicked] = useState<{ path: string; preview: Preview } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async <T,>(kind: Busy, fn: () => Promise<T>): Promise<T | undefined> => {
    if (busy) return undefined;
    setBusy(kind);
    setError(null);
    try {
      return await holdOpen(fn);
    } catch (e) {
      setError(typeof e === "string" ? e : "Something went wrong. Please try again.");
      return undefined;
    } finally {
      setBusy(null);
    }
  };

  const exportNow = async () => {
    const path = await run("export", () => invoke<string | null>("backup_export"));
    if (path) {
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2400);
    }
  };

  const pick = async () => {
    const r = await run("pick", () => invoke<{ path: string; preview: Preview } | null>("backup_pick"));
    if (r) setPicked(r);
  };

  const restore = async () => {
    if (!picked) return;
    await run("restore", () => invoke("backup_restore", { path: picked.path }));
  };

  return (
    <div className="flex flex-col gap-1.5 px-1">
      <AccountSection />
      <SyncSection />
      <p className="px-2 pb-1 pt-2 text-[0.74rem] leading-snug text-muted">
        A backup holds your level, coins, wardrobe, farm, settings and notes. Clipboard history and agent activity are never included.
      </p>

      <ActionButton icon={<Download size={16} aria-hidden />} busy={busy === "export"} done={saved} disabled={!!busy} onClick={() => void exportNow()}>
        {saved ? "Backup saved" : "Save a backup"}
      </ActionButton>
      <ActionButton icon={<Upload size={16} aria-hidden />} busy={busy === "pick"} disabled={!!busy} onClick={() => void pick()}>
        Restore from a backup
      </ActionButton>

      {picked && (
        <div className="mt-1 rounded-[12px] border border-line bg-surface-2 p-3" role="alertdialog" aria-label="Restore this backup?">
          <p className="text-[0.84rem] font-bold">Restore this backup?</p>
          <p className="text-[0.72rem] text-muted">Saved {formatLocalDate(picked.preview.createdAt)}</p>
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[0.76rem]">
            <dt className="text-muted">XP</dt>
            <dd className="text-right font-bold tabular-nums">{picked.preview.xpTotal.toLocaleString()}</dd>
            <dt className="text-muted">Coins</dt>
            <dd className="text-right font-bold tabular-nums">{picked.preview.coins.toLocaleString()}</dd>
            <dt className="text-muted">Items</dt>
            <dd className="text-right font-bold tabular-nums">{picked.preview.items}</dd>
            <dt className="text-muted">Notes</dt>
            <dd className="text-right font-bold tabular-nums">{picked.preview.notes}</dd>
          </dl>
          <p className="mt-2 text-[0.7rem] leading-snug text-muted">This replaces what's on this PC. We'll keep a safety copy of your current data first.</p>
          <div className="mt-2.5 flex gap-2">
            <button
              type="button"
              onClick={() => setPicked(null)}
              disabled={busy === "restore"}
              className="h-8 flex-1 rounded-[9px] text-[0.8rem] font-semibold hover:bg-surface active:scale-[0.98] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void restore()}
              disabled={busy === "restore"}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[9px] bg-accent text-[0.8rem] font-bold text-on-accent active:scale-[0.98] disabled:opacity-60"
            >
              {busy === "restore" && <LoaderCircle size={14} className="animate-spin" aria-hidden />}
              {busy === "restore" ? "Restoring" : "Restore"}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-[10px] bg-accent-soft px-3 py-2 text-[0.76rem] leading-snug">
          {error}
        </p>
      )}
      <p className="px-2 pt-1 text-[0.7rem] leading-snug text-muted">Cloudy also keeps an automatic backup every week on this PC.</p>
      <PrivacySection />
    </div>
  );
}

function ActionButton({
  icon,
  children,
  busy,
  done,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  busy?: boolean;
  done?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-busy={busy}
      className="flex h-11 w-full items-center gap-3 rounded-[12px] bg-surface-2 px-3 text-left text-[0.86rem] font-semibold transition-[background-color,transform,opacity] hover:bg-accent-soft active:scale-[0.985] disabled:cursor-default disabled:opacity-60"
    >
      <span className="text-muted">{busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden /> : done ? <Check size={16} className="text-accent" aria-hidden /> : icon}</span>
      {children}
    </button>
  );
}
