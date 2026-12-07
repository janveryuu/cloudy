import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Accessibility, Droplets, Eye, Minus, PersonStanding, Plus, SkipForward, type LucideIcon } from "lucide-react";
import { isTauri } from "../lib/agents";
import { useT, type StringKey } from "../lib/i18n";
import { Switch } from "./AgentsView";


interface ReminderView {
  kind: "water" | "stretch" | "eyes" | "posture";
  enabled: boolean;
  intervalMin: number;
  nextAt: number;
}

const REMINDER_LABEL: Record<ReminderView["kind"], StringKey> = {
  water: "reminder.water",
  stretch: "reminder.stretch",
  eyes: "reminder.eyes",
  posture: "reminder.posture",
};

/** Wellbeing reminders: on/off and how often. Used by the menu and Cloudy Home. */
export function RemindersView({ variant = "list" }: { variant?: "list" | "cards" }) {
  const [rows, setRows] = useState<ReminderView[]>([]);
  const t = useT();
  useEffect(() => {
    if (!isTauri()) return;
    void invoke<ReminderView[]>("reminders_get").then(setRows);
  }, []);
  const set = (r: ReminderView, patch: Partial<ReminderView>) => {
    const next = { ...r, ...patch };
    setRows((all) => all.map((x) => (x.kind === r.kind ? next : x)));
    void invoke<ReminderView[]>("reminders_set", { kind: r.kind, enabled: next.enabled, intervalMin: next.intervalMin }).then(setRows);
  };
  const refresh = () => void invoke<ReminderView[]>("reminders_get").then(setRows);
  if (variant === "cards") return <ReminderCards rows={rows} set={set} refresh={refresh} />;
  return (
    <ul className="flex flex-col gap-1.5 px-1">
      {rows.map((r) => (
        <li key={r.kind} className="rounded-[12px] bg-surface-2 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.86rem] font-semibold">{t(REMINDER_LABEL[r.kind])}</span>
            <Switch on={r.enabled} label={t(REMINDER_LABEL[r.kind])} onChange={(on) => set(r, { enabled: on })} />
          </div>
          <div className={`mt-1.5 flex items-center gap-2 text-[0.78rem] text-muted ${r.enabled ? "" : "opacity-50"}`}>
            {t("reminder.every")}
            <button type="button" aria-label={t("reminder.less")} disabled={!r.enabled} onClick={() => set(r, { intervalMin: Math.max(5, r.intervalMin - 5) })} className="grid h-6 w-6 place-items-center rounded-full hover:bg-surface">
              <Minus size={13} aria-hidden />
            </button>
            <span className="w-14 text-center font-bold tabular-nums text-ink">{t("reminder.minutes", { n: r.intervalMin })}</span>
            <button type="button" aria-label={t("reminder.more")} disabled={!r.enabled} onClick={() => set(r, { intervalMin: Math.min(240, r.intervalMin + 5) })} className="grid h-6 w-6 place-items-center rounded-full hover:bg-surface">
              <Plus size={13} aria-hidden />
            </button>
          </div>
        </li>
      ))}
      <p className="px-2 pt-1 text-[0.72rem] leading-snug text-muted">{t("reminder.note")}</p>
    </ul>
  );
}

// ------------------------------------------------------------ Home cards

const PRESETS = [15, 20, 30, 45, 60, 90];
const META: Record<ReminderView["kind"], { icon: LucideIcon; why: string }> = {
  water: { icon: Droplets, why: "Small sips through the day keep energy and focus up." },
  stretch: { icon: PersonStanding, why: "A quick stretch loosens shoulders and wakes you up." },
  eyes: { icon: Eye, why: "20-20-20: every 20 min, look 20 feet away for 20 seconds." },
  posture: { icon: Accessibility, why: "Feet flat, back tall, screen at eye level." },
};

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

function nextLabel(at: number, now: number) {
  const m = Math.max(0, Math.round((at - now) / 60000));
  if (m < 1) return "Next any moment";
  if (m < 60) return `Next in ${m} min`;
  const h = Math.floor(m / 60);
  return `Next in ${h} h ${m % 60 ? `${m % 60} min` : ""}`.trim();
}

function ReminderCards({ rows, set, refresh }: { rows: ReminderView[]; set: (r: ReminderView, p: Partial<ReminderView>) => void; refresh: () => void }) {
  const t = useT();
  const now = useNow(15000);
  if (rows.length === 0) {
    return (
      <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-[168px] animate-pulse rounded-[18px] bg-surface-2" />
        ))}
      </div>
    );
  }
  return (
    <ul className="grid grid-cols-1 gap-3 @2xl:grid-cols-2">
      {rows.map((r) => {
        const { icon: Icon, why } = META[r.kind];
        const label = t(REMINDER_LABEL[r.kind]);
        return (
          <li key={r.kind} className="glass-card flex flex-col gap-3 p-4">
            <div className="flex items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-accent-soft text-accent" aria-hidden>
                <Icon size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[0.98rem] font-extrabold">{label}</p>
                <p className="text-[0.78rem] leading-snug text-muted">{why}</p>
              </div>
              <Switch on={r.enabled} label={label} onChange={(on) => set(r, { enabled: on })} />
            </div>
            <fieldset disabled={!r.enabled} className={`flex flex-col gap-2.5 transition-opacity ${r.enabled ? "" : "opacity-45"}`}>
              <legend className="sr-only">How often: {label}</legend>
              <div role="radiogroup" aria-label={`How often: ${label}`} className="flex flex-wrap gap-1.5">
                {PRESETS.map((m) => {
                  const on = r.intervalMin === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => set(r, { intervalMin: m })}
                      className={`h-8 min-w-[52px] rounded-full px-3 text-[0.8rem] font-bold tabular-nums transition-[background-color,color,transform] duration-150 active:scale-95 ${
                        on ? "btn-accent" : "bg-surface-2 text-muted hover:text-ink"
                      }`}
                    >
                      {m} min
                    </button>
                  );
                })}
                <IntervalField value={r.intervalMin} custom={!PRESETS.includes(r.intervalMin)} onChange={(v) => set(r, { intervalMin: v })} label={label} />
              </div>
              {r.enabled && (
                <div className="flex items-center justify-between gap-2 text-[0.78rem]">
                  <span className="font-semibold tabular-nums text-muted">{nextLabel(r.nextAt, now)}</span>
                  <button
                    type="button"
                    onClick={() => void invoke("reminder_respond", { kind: r.kind, action: "skip" }).then(refresh)}
                    className="flex h-8 items-center gap-1 rounded-[10px] px-2.5 font-bold text-muted transition-colors hover:bg-surface-2 hover:text-ink active:scale-95"
                  >
                    <SkipForward size={13} aria-hidden /> Skip next
                  </button>
                </div>
              )}
            </fieldset>
          </li>
        );
      })}
    </ul>
  );
}

/** Custom interval: type it, scroll it, or nudge with the arrow keys / ± buttons. 5-240 min. */
function IntervalField({ value, custom, onChange, label }: { value: number; custom: boolean; onChange: (v: number) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (v: number) => Math.min(240, Math.max(5, Math.round(v)));
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft);
    setDraft(null);
    if (Number.isFinite(n) && n > 0 && clamp(n) !== value) onChange(clamp(n));
  };
  const step = (d: number) => onChange(clamp(value + d));
  return (
    <span
      className={`flex h-8 items-center rounded-full ps-1 pe-1 ${custom ? "bg-accent-soft ring-2 ring-[var(--accent)]" : "bg-surface-2"}`}
      onWheel={(e) => {
        if (document.activeElement !== e.currentTarget.querySelector("input")) return;
        step(e.deltaY < 0 ? 5 : -5);
      }}
    >
      <button type="button" aria-label={`5 minutes less: ${label}`} onClick={() => step(-5)} className="grid h-6 w-6 place-items-center rounded-full text-muted hover:bg-surface hover:text-ink">
        <Minus size={12} aria-hidden />
      </button>
      <input
        inputMode="numeric"
        aria-label={`Custom minutes: ${label}`}
        value={draft ?? String(value)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            step(e.key === "ArrowUp" ? 5 : -5);
          }
        }}
        className="w-9 bg-transparent text-center text-[0.8rem] font-bold tabular-nums outline-none"
      />
      <span className="pe-1 text-[0.74rem] font-semibold text-muted">min</span>
      <button type="button" aria-label={`5 minutes more: ${label}`} onClick={() => step(5)} className="grid h-6 w-6 place-items-center rounded-full text-muted hover:bg-surface hover:text-ink">
        <Plus size={12} aria-hidden />
      </button>
    </span>
  );
}
