import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { FolderSync, LoaderCircle, RefreshCw } from "lucide-react";
import { isTauri } from "../lib/agents";
import { friendly } from "../lib/errors";
import { holdOpen } from "../lib/menuHold";
import { ago, formatLocalDate } from "../lib/time";

interface Totals {
  xp: number;
  coins: number;
  savedAt: number | null;
}

interface SyncStatus {
  folder: string | null;
  pausedByAccount: boolean;
  suggested: string | null;
  syncing: boolean;
  lastSync: number | null;
  error: string | null;
  conflict: { local: Totals; cloud: Totals } | null;
}

function useSync(): SyncStatus | null {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<SyncStatus>("sync_status")
      .then((s) => alive && setStatus(s))
      .catch(() => undefined);
    const un = listen<SyncStatus>("sync://changed", ({ payload }) => setStatus(payload));
    // Signing in or out of a Cloudy account pauses or resumes folder sync.
    const unAccount = listen("account://changed", () => {
      void invoke<SyncStatus>("sync_status")
        .then((s) => alive && setStatus(s))
        .catch(() => undefined);
    });
    return () => {
      alive = false;
      void un.then((f) => f());
      void unAccount.then((f) => f());
    };
  }, []);
  return status;
}

/** Last two parts of a path, e.g. "OneDrive\Cloudy". */
const shortPath = (p: string) => p.split(/[\\/]/).filter(Boolean).slice(-2).join("\\");

/** Keep progress on every PC through a folder OneDrive/Google Drive/Dropbox already syncs. */
export function SyncSection() {
  const status = useSync();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (key: string, fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      await holdOpen(fn);
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(null);
    }
  };

  if (!status) return <div className="h-[104px] animate-pulse rounded-[12px] bg-surface-2" aria-label="Loading sync" />;

  const shownError = error ?? status.error;

  if (status.pausedByAccount) {
    return (
      <p className="flex items-start gap-2 rounded-[12px] bg-surface-2 px-3 py-2.5 text-[0.74rem] leading-snug text-muted">
        <FolderSync size={15} className="mt-0.5 shrink-0" aria-hidden />
        {status.folder
          ? "Folder sync is paused while you're signed in. Your account keeps every PC in sync."
          : "Prefer no account? Sign out to sync through a OneDrive or Google Drive folder instead."}
      </p>
    );
  }

  if (!status.folder) {
    return (
      <div className="rounded-[12px] bg-surface-2 p-3">
        <p className="flex items-center gap-2 text-[0.86rem] font-bold">
          <FolderSync size={16} className="text-accent" aria-hidden />
          Or sync with a folder
        </p>
        <p className="mt-0.5 text-[0.74rem] leading-snug text-muted">
          No account needed. Cloudy saves your level, coins, wardrobe, farm and settings into a folder that OneDrive, Google Drive or Dropbox
          already syncs. Pick the same folder on each PC.
        </p>
        <div className="mt-2.5 flex flex-col gap-1.5">
          {status.suggested && (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void act("onedrive", () => invoke("sync_choose_folder", { useSuggested: true }))}
              className="flex h-9 items-center justify-center gap-2 rounded-[10px] bg-accent text-[0.82rem] font-bold text-on-accent transition-[transform,opacity] active:scale-[0.985] disabled:opacity-60"
            >
              {busy === "onedrive" && <LoaderCircle size={14} className="animate-spin" aria-hidden />}
              Use OneDrive
            </button>
          )}
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void act("pick", () => invoke("sync_choose_folder", { useSuggested: false }))}
            className="flex h-9 items-center justify-center gap-2 rounded-[10px] border border-line bg-surface text-[0.82rem] font-bold transition-[transform,opacity] hover:bg-accent-soft active:scale-[0.985] disabled:opacity-60"
          >
            {busy === "pick" && <LoaderCircle size={14} className="animate-spin" aria-hidden />}
            Choose a folder…
          </button>
        </div>
        {shownError && (
          <p role="alert" className="mt-2 text-[0.74rem] leading-snug text-accent">
            {shownError}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-[12px] bg-surface-2 p-3">
      <div className="flex items-center gap-2.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-soft text-accent">
          <FolderSync size={16} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.84rem] font-bold" title={status.folder}>
            Syncing to {shortPath(status.folder)}
          </p>
          <p className="text-[0.72rem] text-muted">
            {status.syncing ? "Syncing…" : status.lastSync ? `Synced ${ago(status.lastSync)}` : "Not synced yet"}
          </p>
        </div>
        <button
          type="button"
          aria-label="Sync now"
          disabled={status.syncing}
          onClick={() => void invoke("sync_now")}
          className="grid h-8 w-8 place-items-center rounded-full hover:bg-surface active:scale-95 disabled:opacity-50"
        >
          <RefreshCw size={15} className={status.syncing ? "animate-spin" : ""} aria-hidden />
        </button>
      </div>

      {status.conflict && (
        <div className="mt-2.5 rounded-[10px] border border-line bg-surface p-2.5" role="alertdialog" aria-label="Which progress should Cloudy keep?">
          <p className="text-[0.8rem] font-bold">Which progress should Cloudy keep?</p>
          <p className="text-[0.7rem] leading-snug text-muted">This PC and your other PC both changed since the last sync. The other one will be replaced.</p>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {(
              [
                ["local", "This PC", status.conflict.local],
                ["cloud", "Other PC", status.conflict.cloud],
              ] as const
            ).map(([keep, label, t]) => (
              <button
                key={keep}
                type="button"
                disabled={!!busy}
                onClick={() => void act(keep, () => invoke("sync_resolve", { keep }))}
                className="rounded-[9px] bg-surface-2 p-2 text-left transition-[transform,background-color] hover:bg-accent-soft active:scale-[0.98] disabled:opacity-60"
              >
                <span className="flex items-center gap-1 text-[0.76rem] font-bold">
                  {busy === keep && <LoaderCircle size={12} className="animate-spin" aria-hidden />}
                  Keep {label}
                </span>
                <span className="block text-[0.7rem] tabular-nums text-muted">
                  {t.xp.toLocaleString()} XP · {t.coins.toLocaleString()} coins
                </span>
                {t.savedAt && <span className="block text-[0.66rem] text-muted">{formatLocalDate(t.savedAt)}</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {shownError && (
        <p role="alert" className="mt-2 text-[0.74rem] leading-snug text-accent">
          {shownError}
        </p>
      )}

      <div className="mt-2 flex gap-1.5">
        <button
          type="button"
          disabled={!!busy}
          onClick={() => void act("pick", () => invoke("sync_choose_folder", { useSuggested: false }))}
          className="h-8 flex-1 rounded-[9px] text-[0.76rem] font-semibold hover:bg-surface active:scale-[0.98] disabled:opacity-60"
        >
          Change folder
        </button>
        <button
          type="button"
          disabled={!!busy}
          onClick={() => void act("stop", () => invoke("sync_stop"))}
          className="h-8 flex-1 rounded-[9px] text-[0.76rem] font-semibold text-muted hover:bg-surface active:scale-[0.98] disabled:opacity-60"
        >
          Stop syncing
        </button>
      </div>
    </div>
  );
}
