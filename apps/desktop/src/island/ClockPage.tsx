import { Settings2 } from "lucide-react";
import { cityName, clockParts, utcOffset, useClocks } from "../lib/clocks";

export function ClockPage({ onSettings }: { onSettings: () => void }) {
  const { zones, selected, setSelected, now } = useClocks();
  const zone = zones[selected] ?? zones[0] ?? "UTC";
  const parts = clockParts(zone, now);

  return (
    <div className="flex h-full items-stretch gap-6">
      <div className="flex min-w-0 flex-1 flex-col justify-between">
        <p className="text-[0.82rem] font-semibold text-[var(--island-muted)]">{parts.weekdayDate}</p>
        <p className="flex items-end gap-2 leading-none">
          <span className="font-clock text-[4.1rem] font-[200] tracking-[-0.03em] tabular-nums text-[var(--island-text)]">
            {parts.hm}
          </span>
          <span className="mb-2 text-[0.95rem] font-semibold text-[var(--island-muted)]">{parts.period}</span>
        </p>
        <p className="text-[0.75rem] text-[var(--island-muted)]">
          {cityName(zone)} · {utcOffset(zone, now)}
        </p>
      </div>
      <div className="flex w-[118px] shrink-0 flex-col items-stretch justify-center gap-0.5">
        {zones.map((z, i) => {
          const active = i === selected;
          return (
            <button
              key={z}
              type="button"
              onClick={() => setSelected(i)}
              className={`flex items-center justify-between gap-2 rounded-[8px] px-2 py-1 text-left text-[0.8rem] transition-colors duration-150 hover:bg-white/10 ${
                active ? "font-bold text-[var(--island-text)]" : "text-[var(--island-muted)]"
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${active ? "bg-white" : "bg-transparent"}`} aria-hidden />
                <span className="truncate">{cityName(z)}</span>
              </span>
              {!active && <span className="tabular-nums">{clockParts(z, now).hm}</span>}
            </button>
          );
        })}
        <button
          type="button"
          onClick={onSettings}
          aria-label="Clock settings"
          className="mt-1 grid h-7 w-7 place-items-center self-center rounded-full text-[var(--island-muted)] transition-colors hover:bg-white/10 hover:text-white"
        >
          <Settings2 size={15} aria-hidden />
        </button>
      </div>
    </div>
  );
}
