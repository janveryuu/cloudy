import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, ClipboardX, LoaderCircle, RotateCcw, Trash2 } from "lucide-react";

const STORES: [string, string][] = [
  ["On this PC", "Level, coins, wardrobe, farm, settings, notes, clipboard history (7 days), and counts of agent events."],
  ["In your sync folder (if you turn on sync)", "Level, coins, wardrobe, farm and settings, in your own OneDrive, Google Drive or Dropbox."],
  ["Never", "Your prompts, agent replies, file contents, or which keys you press."],
];

/** What Cloudy keeps, and the tools to clear it. */
export function PrivacySection() {
  const [cleared, setCleared] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clearClipboard = async () => {
    setError(null);
    try {
      await invoke("clipboard_clear");
      setCleared(true);
      window.setTimeout(() => setCleared(false), 2000);
    } catch (e) {
      setError(typeof e === "string" ? e : "Couldn't clear the clipboard history.");
    }
  };

  return (
    <div className="mt-3 flex flex-col gap-1.5">
      <p className="px-2 text-[0.72rem] font-bold uppercase tracking-wide text-muted">Privacy</p>
      <dl className="rounded-[12px] bg-surface-2 px-3 py-2.5">
        {STORES.map(([where, what]) => (
          <div key={where} className="py-1">
            <dt className="text-[0.78rem] font-bold">{where}</dt>
            <dd className="text-[0.72rem] leading-snug text-muted">{what}</dd>
          </div>
        ))}
      </dl>

      <button
        type="button"
        onClick={() => void clearClipboard()}
        className="flex h-10 w-full items-center gap-3 rounded-[12px] bg-surface-2 px-3 text-left text-[0.84rem] font-semibold transition-[background-color,transform] hover:bg-accent-soft active:scale-[0.985]"
      >
        <span className="text-muted">{cleared ? <Check size={16} className="text-accent" aria-hidden /> : <ClipboardX size={16} aria-hidden />}</span>
        {cleared ? "Clipboard history cleared" : "Clear clipboard history"}
      </button>

      <ConfirmAction
        icon={<RotateCcw size={16} aria-hidden />}
        label="Start the game over"
        word="RESET"
        explain="Resets level, coins, wardrobe and farm to the beginning. Notes and settings stay. A safety copy is saved first."
        run={() => invoke("data_reset_progress")}
        onError={setError}
      />
      <ConfirmAction
        icon={<Trash2 size={16} aria-hidden />}
        label="Delete all Cloudy data"
        word="DELETE"
        explain="Removes everything Cloudy keeps on this PC, including backups and notes, disconnects your agents and signs you out. This can't be undone."
        run={() => invoke("data_delete_all")}
        onError={setError}
      />

      {error && (
        <p role="alert" className="rounded-[10px] bg-accent-soft px-3 py-2 text-[0.76rem] leading-snug">
          {error}
        </p>
      )}
    </div>
  );
}

function ConfirmAction({
  icon,
  label,
  word,
  explain,
  run,
  onError,
}: {
  icon: React.ReactNode;
  label: string;
  word: string;
  explain: string;
  run: () => Promise<unknown>;
  onError: (e: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);

  const go = async () => {
    if (busy || typed.trim() !== word) return;
    setBusy(true);
    onError(null);
    try {
      await run();
      setOpen(false);
      setTyped("");
    } catch (e) {
      onError(typeof e === "string" ? e : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[12px] bg-surface-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-10 w-full items-center gap-3 rounded-[12px] px-3 text-left text-[0.84rem] font-semibold transition-[background-color,transform] hover:bg-accent-soft active:scale-[0.985]"
      >
        <span className="text-muted">{icon}</span>
        {label}
      </button>
      {open && (
        <div className="px-3 pb-3">
          <p className="text-[0.72rem] leading-snug text-muted">
            {explain} Type <b className="text-ink">{word}</b> to confirm.
          </p>
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void go()}
            aria-label={`Type ${word} to confirm`}
            autoComplete="off"
            spellCheck={false}
            className="mt-1.5 h-8 w-full rounded-[8px] border border-line bg-surface px-2 text-[0.8rem] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          />
          <button
            type="button"
            disabled={typed.trim() !== word || busy}
            onClick={() => void go()}
            className="mt-1.5 flex h-8 w-full items-center justify-center gap-1.5 rounded-[8px] bg-accent text-[0.78rem] font-bold text-on-accent active:scale-[0.98] disabled:opacity-50"
          >
            {busy && <LoaderCircle size={13} className="animate-spin" aria-hidden />}
            {busy ? "Working" : label}
          </button>
        </div>
      )}
    </div>
  );
}
