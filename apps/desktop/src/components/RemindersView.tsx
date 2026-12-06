import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Minus, Plus } from "lucide-react";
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
export function RemindersView() {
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
