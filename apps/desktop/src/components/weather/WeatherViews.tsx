import { useRef, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { motion } from "motion/react";
import { Droplets, Gauge as GaugeIcon, Loader2, LocateFixed, MapPin, Search, Sunrise, Sunset, Thermometer, Wind } from "lucide-react";
import { WeatherGlyph } from "./WeatherGlyph";
import { aqiLabel, clockOf, describe, hourOf, placeLabel, temp, usePlaceSearch, weekdayOf, type Forecast, type Unit } from "../../lib/weather";

/** "Where are you?": city search and Use my location. Nothing is sent before this. */
export function PlaceSetup({ onDone, compact = false }: { onDone?: () => void; compact?: boolean }) {
  const s = usePlaceSearch();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col gap-2" data-no-drag>
      {!compact && (
        <div>
          <p className="text-[1rem] font-extrabold">See your weather</p>
          <p className="text-[0.74rem] leading-snug opacity-80">Search for your city. Cloudy asks Open-Meteo for the forecast, with your place rounded to about a kilometre.</p>
        </div>
      )}
      <label className="flex h-9 items-center gap-2 rounded-[12px] bg-white/20 px-3 ring-1 ring-white/25 backdrop-blur-md focus-within:ring-2 focus-within:ring-white/70">
        <Search size={14} className="shrink-0 opacity-80" aria-hidden />
        <input
          ref={input}
          value={s.query}
          onChange={(e) => s.setQuery(e.target.value)}
          placeholder="City or town"
          aria-label="City or town"
          autoComplete="off"
          spellCheck={false}
          maxLength={80}
          className="min-w-0 flex-1 bg-transparent text-[0.82rem] font-semibold text-white outline-none placeholder:text-white/65"
        />
        {s.busy && <Loader2 size={14} className="shrink-0 animate-spin opacity-80" aria-hidden />}
      </label>
      {s.results && (
        <ul className="flex max-h-[132px] flex-col overflow-y-auto rounded-[12px] bg-black/25 p-1 backdrop-blur-md" role="listbox" aria-label="Places">
          {s.results.length === 0 && !s.busy && <li className="px-2 py-1.5 text-[0.76rem] opacity-80">No place by that name.</li>}
          {s.results.map((p) => (
            <li key={`${p.lat},${p.lon}`}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => void s.choose(p).then((ok) => ok && onDone?.())}
                className="flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[0.78rem] outline-none transition-colors hover:bg-white/15 focus-visible:bg-white/20"
              >
                <MapPin size={12} className="shrink-0 opacity-70" aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-bold">{p.name}</span>
                  <span className="opacity-70"> · {[p.admin, p.country].filter(Boolean).join(", ")}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={() => void s.locate().then((ok) => ok && onDone?.())}
        disabled={s.busy}
        className="flex h-8 items-center justify-center gap-1.5 self-start rounded-full bg-white px-3 text-[0.74rem] font-extrabold text-black outline-none transition-transform active:scale-95 disabled:opacity-60"
      >
        <LocateFixed size={13} aria-hidden />
        Use my location
      </button>
      {s.error && (
        <p role="alert" className="text-[0.74rem] font-semibold text-[#ffd1d1]">
          {s.error}
        </p>
      )}
    </div>
  );
}

/** The next hours: time, icon, temperature and the chance of rain. */
export function HourlyStrip({ f, unit, count = 12, dense = false }: { f: Forecast; unit: Unit; count?: number; dense?: boolean }) {
  return (
    <div
      data-no-drag
      className="no-scrollbar flex gap-1 overflow-x-auto"
      onWheel={(e) => {
        e.stopPropagation();
        e.currentTarget.scrollLeft += e.deltaY;
      }}
    >
      {f.hours.slice(0, count).map((h, i) => {
        const d = describe(h.code);
        return (
          <div key={h.time} className={`flex shrink-0 flex-col items-center gap-1 rounded-[12px] ${dense ? "w-[44px] py-1" : "w-[48px] py-1.5"} ${i === 0 ? "bg-white/15" : ""}`}>
            <span className="text-[0.64rem] font-bold opacity-80">{i === 0 ? "Now" : hourOf(h.time)}</span>
            <WeatherGlyph sky={d.sky} night={!h.isDay} size={dense ? 20 : 22} />
            <span className="text-[0.8rem] font-extrabold tabular-nums">{temp(h.temp, unit)}°</span>
            <span className="h-3 text-[0.58rem] font-bold tabular-nums text-[#9fd6ff]">{h.rain && h.rain >= 20 ? `${Math.round(h.rain)}%` : ""}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Seven days, each with a bar placed on the week's range (cool → warm). */
export function DailyList({ f, unit }: { f: Forecast; unit: Unit }) {
  const lo = Math.min(...f.days.map((d) => d.min));
  const hi = Math.max(...f.days.map((d) => d.max));
  const span = Math.max(1, hi - lo);
  return (
    <ul className="flex flex-col">
      {f.days.map((d, i) => {
        const info = describe(d.code);
        const left = ((d.min - lo) / span) * 100;
        const width = Math.max(6, ((d.max - d.min) / span) * 100);
        return (
          <li key={d.date} className="flex h-8 items-center gap-2 text-[0.78rem]">
            <span className="w-11 shrink-0 font-bold">{weekdayOf(d.date, i)}</span>
            <WeatherGlyph sky={info.sky} size={20} />
            <span className="w-8 shrink-0 text-[0.62rem] font-bold tabular-nums text-[#7cc4ff]">{d.rain && d.rain >= 20 ? `${Math.round(d.rain)}%` : ""}</span>
            <span className="w-8 shrink-0 text-right tabular-nums opacity-70">{temp(d.min, unit)}°</span>
            <span className="relative h-[5px] flex-1 overflow-hidden rounded-full bg-[color-mix(in_srgb,currentColor_14%,transparent)]">
              <motion.span
                className="absolute inset-y-0 rounded-full"
                style={{ left: `${left}%`, background: "linear-gradient(90deg,#5fb4ff,#9be37b,#ffd24f,#ff8a4c)", backgroundSize: `${(100 / width) * 100}% 100%`, backgroundPosition: `${(left / Math.max(1, 100 - width)) * 100}% 0` }}
                initial={{ width: 0 }}
                animate={{ width: `${width}%` }}
                transition={{ type: "spring", stiffness: 140, damping: 22, delay: i * 0.03 }}
              />
            </span>
            <span className="w-8 shrink-0 tabular-nums font-bold">{temp(d.max, unit)}°</span>
          </li>
        );
      })}
    </ul>
  );
}

function Tile({ icon, label, value, sub }: { icon: ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[12px] px-2.5 py-2" style={{ background: "var(--ui-well)" }}>
      <p className="flex items-center gap-1 text-[0.62rem] font-bold uppercase tracking-[0.05em]" style={{ color: "var(--ui-muted)" }}>
        {icon}
        {label}
      </p>
      <p className="mt-0.5 text-[0.95rem] font-extrabold tabular-nums leading-tight">{value}</p>
      {sub && (
        <p className="truncate text-[0.66rem]" style={{ color: "var(--ui-muted)" }}>
          {sub}
        </p>
      )}
    </div>
  );
}

/** Feels like, humidity, wind, UV, air quality, sunrise and sunset. */
export function DetailTiles({ f, unit }: { f: Forecast; unit: Unit }) {
  const today = f.days[0];
  const aqi = f.aqi !== null ? aqiLabel(f.aqi) : null;
  const windUnit = unit === "f" ? "mph" : "km/h";
  const wind = unit === "f" ? f.current.wind * 0.621371 : f.current.wind;
  return (
    <div className="grid grid-cols-3 gap-1.5">
      <Tile icon={<Thermometer size={11} aria-hidden />} label="Feels like" value={`${temp(f.current.feels, unit)}°`} />
      <Tile icon={<Droplets size={11} aria-hidden />} label="Humidity" value={`${Math.round(f.current.humidity)}%`} />
      <Tile icon={<Wind size={11} aria-hidden />} label="Wind" value={`${Math.round(wind)}`} sub={windUnit} />
      <Tile icon={<GaugeIcon size={11} aria-hidden />} label="Air" value={f.aqi !== null ? `${Math.round(f.aqi)}` : "—"} sub={aqi?.label} />
      <Tile icon={<Sunrise size={11} aria-hidden />} label="Sunrise" value={today?.sunrise ? clockOf(today.sunrise) : "—"} />
      <Tile icon={<Sunset size={11} aria-hidden />} label="Sunset" value={today?.sunset ? clockOf(today.sunset) : "—"} sub={today?.uv != null ? `UV ${Math.round(today.uv)}` : undefined} />
    </div>
  );
}

/** "Updated 12 min ago" once a forecast is getting old (or offline). */
export function ageNote(f: Forecast, offline: boolean): string | null {
  const mins = Math.round((Date.now() - f.fetchedAt) / 60000);
  if (!offline && mins < 30) return null;
  const age = mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
  return offline ? `Offline · updated ${age}` : `Updated ${age}`;
}

export function forgetPlace() {
  void invoke("weather_set_place", { place: null }).catch(() => undefined);
}

export { placeLabel };
