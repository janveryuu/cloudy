import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Cloud, LoaderCircle, LogOut, RefreshCw } from "lucide-react";
import { isTauri } from "../lib/agents";
import { ago, formatLocalDate } from "../lib/time";

interface Totals {
  xp: number;
  coins: number;
  savedAt: number | null;
}

export interface AccountStatus {
  configured: boolean;
  signedIn: boolean;
  signingIn: boolean;
  syncing: boolean;
  name: string | null;
  lastSync: number | null;
  error: string | null;
  conflict: { local: Totals; cloud: Totals } | null;
  /** Sign-in options switched on; null until known. */
  providers: string[] | null;
}

export function useAccount(): AccountStatus | null {
  const [status, setStatus] = useState<AccountStatus | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<AccountStatus>("account_status")
      .then((s) => alive && setStatus(s))
      .catch(() => undefined);
    const un = listen<AccountStatus>("account://changed", ({ payload }) => setStatus(payload));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);
  return status;
}

const errorText = (e: unknown) => (typeof e === "string" ? e : "Something went wrong. Please try again.");

/** Optional account: sign in with GitHub or Google to keep progress in sync across PCs. */
export function AccountSection() {
  const status = useAccount();
  const [busy, setBusy] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState("");
  const [deleting, setDeleting] = useState(false);

  const act = async (key: string, fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(key);
    setLocalError(null);
    try {
      await fn();
    } catch (e) {
      setLocalError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  if (!status) {
    return <div className="h-[92px] animate-pulse rounded-[12px] bg-surface-2" aria-label="Loading account" />;
  }

  // Accounts only show when a server is configured in this build.
  if (!status.configured) return null;
  const providers = (status.providers ?? ["github", "google"]).filter((p): p is "github" | "google" => p === "github" || p === "google");
  if (!status.signedIn && providers.length === 0) {
    return (
      <p className="rounded-[12px] bg-surface-2 px-3 py-2.5 text-[0.76rem] leading-snug text-muted">
        Cloud sync is getting ready. Backups below work in the meantime.
      </p>
    );
  }

  const error = localError ?? status.error;

  if (!status.signedIn) {
    return (
      <div className="rounded-[12px] bg-surface-2 p-3">
        <p className="text-[0.86rem] font-bold">Keep progress on every PC</p>
        <p className="mt-0.5 text-[0.74rem] leading-snug text-muted">
          Optional and free. Syncs level, coins, wardrobe, farm and settings. Notes, clipboard and agent activity stay on this PC.
        </p>
        <div className="mt-2.5 flex flex-col gap-1.5">
          {providers.map((p) => (
            <button
              key={p}
              type="button"
              disabled={status.signingIn || !!busy}
              onClick={() => void act(p, () => invoke("account_sign_in", { provider: p }))}
              className="flex h-9 items-center justify-center gap-2 rounded-[10px] border border-line bg-surface text-[0.82rem] font-bold transition-[transform,opacity] hover:bg-accent-soft active:scale-[0.985] disabled:opacity-60"
            >
              {busy === p && <LoaderCircle size={14} className="animate-spin" aria-hidden />}
              {busy === p ? "Finish in your browser" : `Sign in with ${p === "github" ? "GitHub" : "Google"}`}
            </button>
          ))}
        </div>
        {error && (
          <p role="alert" className="mt-2 text-[0.74rem] leading-snug text-accent">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-[12px] bg-surface-2 p-3">
      <div className="flex items-center gap-2.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-soft text-[0.84rem] font-bold">
          {(status.name ?? "C").slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.86rem] font-bold">{status.name}</p>
          <p className="flex items-center gap-1 text-[0.72rem] text-muted">
            <Cloud size={12} aria-hidden />
            {status.syncing ? "Syncing…" : status.lastSync ? `Synced ${ago(status.lastSync)}` : "Not synced yet"}
          </p>
        </div>
        <button
          type="button"
          aria-label="Sync now"
          disabled={status.syncing}
          onClick={() => void invoke("account_sync")}
          className="grid h-8 w-8 place-items-center rounded-full hover:bg-surface active:scale-95 disabled:opacity-50"
        >
          <RefreshCw size={15} className={status.syncing ? "animate-spin" : ""} aria-hidden />
        </button>
      </div>

      {status.conflict && (
        <div className="mt-2.5 rounded-[10px] border border-line bg-surface p-2.5" role="alertdialog" aria-label="Which progress should Cloudy keep?">
          <p className="text-[0.8rem] font-bold">Which progress should Cloudy keep?</p>
          <p className="text-[0.7rem] leading-snug text-muted">This PC and your cloud save both changed. The other one will be replaced.</p>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {(
              [
                ["local", "This PC", status.conflict.local],
                ["cloud", "Cloud save", status.conflict.cloud],
              ] as const
            ).map(([keep, label, t]) => (
              <button
                key={keep}
                type="button"
                disabled={!!busy}
                onClick={() => void act(keep, () => invoke("account_resolve", { keep }))}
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

      {error && (
        <p role="alert" className="mt-2 text-[0.74rem] leading-snug text-accent">
          {error}
        </p>
      )}

      <div className="mt-2 flex gap-1.5">
        <button
          type="button"
          disabled={!!busy}
          onClick={() => void act("out", () => invoke("account_sign_out"))}
          className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[9px] text-[0.76rem] font-semibold hover:bg-surface active:scale-[0.98] disabled:opacity-60"
        >
          <LogOut size={13} aria-hidden />
          Sign out
        </button>
        <button
          type="button"
          onClick={() => setConfirmDelete(confirmDelete ? "" : " ")}
          className="h-8 flex-1 rounded-[9px] text-[0.76rem] font-semibold text-muted hover:bg-surface active:scale-[0.98]"
        >
          Delete account
        </button>
      </div>

      {confirmDelete && (
        <div className="mt-2 rounded-[10px] border border-line bg-surface p-2.5">
          <p className="text-[0.74rem] leading-snug">
            This deletes your account and cloud save. Progress on this PC stays. Type <b>DELETE</b> to confirm.
          </p>
          <input
            value={confirmDelete.trim()}
            onChange={(e) => setConfirmDelete(e.target.value || " ")}
            aria-label="Type DELETE to confirm"
            autoComplete="off"
            spellCheck={false}
            className="mt-1.5 h-8 w-full rounded-[8px] border border-line bg-surface-2 px-2 text-[0.8rem] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          />
          <button
            type="button"
            disabled={confirmDelete.trim() !== "DELETE" || deleting}
            onClick={() => {
              setDeleting(true);
              void act("delete", () => invoke("account_delete")).finally(() => {
                setDeleting(false);
                setConfirmDelete("");
              });
            }}
            className="mt-1.5 flex h-8 w-full items-center justify-center gap-1.5 rounded-[8px] bg-accent text-[0.78rem] font-bold text-on-accent active:scale-[0.98] disabled:opacity-50"
          >
            {deleting && <LoaderCircle size={13} className="animate-spin" aria-hidden />}
            {deleting ? "Deleting" : "Delete my account"}
          </button>
        </div>
      )}
    </div>
  );
}
