import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { MapPin, RefreshCw } from "lucide-react";
import { WeatherScene } from "../components/weather/WeatherScene";
import { ageNote, DailyList, HourlyStrip, PlaceSetup } from "../components/weather/WeatherViews";
import { dayPart, describe, temp, unitFor, useWeather } from "../lib/weather";

/**
 * The island's weather: the live scene fills the page and leans with the
 * cursor; the temperature sits on it, with the next hours or the week below.
 */
export function WeatherPage({ units }: { units: string }) {
  const w = useWeather();
  const unit = unitFor(units);
  const [view, setView] = useState<"hours" | "week">("hours");
  const [changing, setChanging] = useState(false);
  const f = w.forecast;
  const info = f ? describe(f.current.code) : null;
  const part = f ? dayPart(f) : "day";

  return (
    <div className="relative h-full text-white" style={{ ["--island-text" as string]: "#fff", ["--island-muted" as string]: "rgb(255 255 255 / 0.7)" }}>
      <WeatherScene sky={info?.sky ?? "partly"} part={part} className="absolute -bottom-10 -left-6 -right-6 -top-4" tilt />
      <div className="pointer-events-none absolute -bottom-10 -left-6 -right-6 -top-4 bg-gradient-to-b from-black/5 via-transparent to-black/35" aria-hidden />
      <div className="relative flex h-full flex-col">
        {w.status === "loading" && !f ? (
          <div className="flex h-full flex-col justify-center gap-3" aria-label="Loading the weather">
            <span className="island-shimmer h-4 w-32 rounded-full" />
            <span className="island-shimmer h-14 w-40 rounded-[14px]" />
            <span className="island-shimmer h-16 w-full rounded-[14px]" />
          </div>
        ) : !f || changing ? (
          <div className="flex h-full items-center">
            <div className="w-[300px] rounded-[18px] bg-black/25 p-3.5 backdrop-blur-md">
              <PlaceSetup onDone={() => setChanging(false)} />
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => setChanging(true)}
                  title="Change place"
                  className="flex max-w-[260px] items-center gap-1 rounded-full text-[0.78rem] font-bold text-white/90 outline-none drop-shadow-[0_1px_2px_rgb(0_0_0/0.4)] hover:text-white"
                >
                  <MapPin size={12} aria-hidden />
                  <span className="truncate">{f.place.name}</span>
                </button>
                <div className="mt-0.5 flex items-end gap-2 drop-shadow-[0_2px_6px_rgb(0_0_0/0.35)]">
                  <motion.span key={`${unit}${f.current.temp}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="font-clock text-[3.6rem] font-[200] leading-none tracking-[-0.04em] tabular-nums">
                    {temp(f.current.temp, unit)}°
                  </motion.span>
                  <span className="mb-1.5">
                    <span className="block text-[0.92rem] font-bold leading-tight">{info!.label}</span>
                    <span className="block text-[0.74rem] font-semibold text-white/80">
                      H {temp(f.days[0]?.max ?? f.current.temp, unit)}° · L {temp(f.days[0]?.min ?? f.current.temp, unit)}° · Feels {temp(f.current.feels, unit)}°
                    </span>
                  </span>
                </div>
                {ageNote(f, w.status === "offline") && <p className="mt-0.5 text-[0.66rem] font-semibold text-white/75">{ageNote(f, w.status === "offline")}</p>}
              </div>
              <div className="flex items-center gap-1" data-no-drag>
                <div className="flex rounded-full bg-black/25 p-0.5 backdrop-blur-md" role="tablist" aria-label="Forecast">
                  {(["hours", "week"] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      role="tab"
                      aria-selected={view === v}
                      onClick={() => setView(v)}
                      className={`rounded-full px-2.5 py-1 text-[0.68rem] font-extrabold outline-none transition-colors ${view === v ? "bg-white text-black" : "text-white/85 hover:text-white"}`}
                    >
                      {v === "hours" ? "Hourly" : "7 days"}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => w.refresh(true)} aria-label="Refresh" title="Refresh" className="grid h-7 w-7 place-items-center rounded-full bg-black/25 text-white/85 outline-none backdrop-blur-md hover:text-white active:scale-90">
                  <RefreshCw size={12} aria-hidden />
                </button>
              </div>
            </div>
            <div className="mt-auto rounded-[16px] bg-black/22 px-2 py-1.5 backdrop-blur-md" style={{ background: "rgb(0 0 0 / 0.22)" }}>
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={view} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }}>
                  {view === "hours" ? (
                    <HourlyStrip f={f} unit={unit} count={12} />
                  ) : (
                    <div data-scroll data-no-drag className="island-scroll max-h-[108px] overflow-y-auto px-1">
                      <DailyList f={f} unit={unit} />
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
