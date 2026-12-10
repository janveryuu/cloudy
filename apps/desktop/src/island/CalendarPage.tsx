import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";

/** Monday-first weeks unless the locale starts on Sunday (en-US and friends). */
function firstDay(): number {
  try {
    const info = (new Intl.Locale(navigator.language) as Intl.Locale & { weekInfo?: { firstDay: number } }).weekInfo;
    return info ? info.firstDay % 7 : 0;
  } catch {
    return 0;
  }
}

/** The weeks of a month as day numbers, `null` for padding cells. */
export function monthGrid(year: number, month: number, weekStart: number): (number | null)[] {
  const lead = (new Date(year, month, 1).getDay() - weekStart + 7) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  return cells;
}

/** Month calendar, like clicking the clock on macOS. */
export function CalendarPage() {
  const today = new Date();
  const [view, setView] = useState(() => ({ y: today.getFullYear(), m: today.getMonth() }));
  const start = firstDay();
  const cells = monthGrid(view.y, view.m, start);
  const title = new Date(view.y, view.m, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const names = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 7 + ((start + i) % 7)).toLocaleDateString(undefined, { weekday: "narrow" }));
  const step = (d: number) => setView((v) => ({ y: v.y + Math.floor((v.m + d) / 12), m: (v.m + d + 12) % 12 }));
  const isToday = (d: number | null) => d === today.getDate() && view.m === today.getMonth() && view.y === today.getFullYear();
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 pb-1">
        <button type="button" onClick={() => setView({ y: today.getFullYear(), m: today.getMonth() })} className="min-w-0 flex-1 truncate text-left text-[0.86rem] font-bold text-[var(--island-text)]">
          {title}
        </button>
        <button type="button" aria-label="Previous month" onClick={() => step(-1)} className="grid h-6 w-6 place-items-center rounded-full text-[var(--island-muted)] hover:bg-fg/10 hover:text-fg">
          <ChevronLeft size={15} aria-hidden />
        </button>
        <button type="button" aria-label="Next month" onClick={() => step(1)} className="grid h-6 w-6 place-items-center rounded-full text-[var(--island-muted)] hover:bg-fg/10 hover:text-fg">
          <ChevronRight size={15} aria-hidden />
        </button>
        <button type="button" onClick={() => void invoke("dock_launch", { target: "ms-settings:dateandtime" }).catch(() => undefined)} className="rounded-full px-2 py-0.5 text-[0.7rem] font-semibold text-[var(--island-muted)] hover:bg-fg/10 hover:text-fg">
          Date &amp; time
        </button>
      </div>
      <div role="grid" aria-label={title} className="grid flex-1 grid-cols-7 content-start gap-y-[1px] text-center text-[0.72rem] tabular-nums">
        {names.map((n, i) => (
          <span key={`h${i}`} role="columnheader" className="pb-0.5 font-semibold text-[var(--island-muted)]">
            {n}
          </span>
        ))}
        {cells.map((d, i) => (
          <span
            key={i}
            role="gridcell"
            aria-current={isToday(d) ? "date" : undefined}
            className={`mx-auto grid h-[19px] w-[22px] place-items-center rounded-full ${isToday(d) ? "bg-[#ff3b30] font-bold text-white" : "text-[var(--island-text)]"}`}
          >
            {d ?? ""}
          </span>
        ))}
      </div>
    </div>
  );
}
