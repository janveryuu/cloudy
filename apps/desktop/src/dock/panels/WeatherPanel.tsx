import { useState } from "react";
import { MapPin } from "lucide-react";
import { WeatherScene } from "../../components/weather/WeatherScene";
import { ageNote, DailyList, DetailTiles, HourlyStrip, PlaceSetup } from "../../components/weather/WeatherViews";
import { dayPart, describe, temp, unitFor, useWeather, type Unit } from "../../lib/weather";
import { useSettings } from "../../lib/settings";
import type { StringKey } from "../../lib/i18n";

type T = (k: StringKey, v?: Record<string, string | number>) => string;

/** The dock's weather popover: a living scene header, the next hours, the week and the details. */
export function WeatherPanel({ t }: { t: T }) {
  const w = useWeather();
  const [settings, set] = useSettings();
  const unit = unitFor(settings["weather.units"]);
  const [changing, setChanging] = useState(false);
  const f = w.forecast;
  const info = f ? describe(f.current.code) : null;

  return (
    <div className="flex flex-col gap-2 p-1.5">
      <div className="relative h-[176px] overflow-hidden rounded-[16px] text-white shadow-[0_8px_24px_-12px_rgb(0_0_0/0.5)]">
        <WeatherScene sky={info?.sky ?? "partly"} part={f ? dayPart(f) : "day"} className="absolute inset-0" tilt />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-black/30" aria-hidden />
        {!f || changing ? (
          <div className="absolute inset-0 flex items-center p-3">
            <div className="w-full rounded-[14px] bg-black/25 p-2.5 backdrop-blur-md">
              {w.status === "loading" && !changing ? <span className="dock-skeleton block h-16 w-full" /> : <PlaceSetup compact onDone={() => setChanging(false)} />}
            </div>
          </div>
        ) : (
          <div className="absolute inset-x-3 bottom-2.5 drop-shadow-[0_2px_6px_rgb(0_0_0/0.4)]">
            <button type="button" onClick={() => setChanging(true)} title={t("weather.change")} className="flex max-w-full items-center gap-1 text-[12px] font-bold text-white/90 outline-none hover:text-white">
              <MapPin size={11} aria-hidden />
              <span className="truncate">{f.place.name}</span>
            </button>
            <div className="flex items-end gap-2">
              <span className="text-[44px] font-[250] leading-none tracking-[-0.04em] tabular-nums">{temp(f.current.temp, unit)}°</span>
              <span className="mb-1">
                <span className="block text-[13px] font-bold leading-tight">{info!.label}</span>
                <span className="block text-[11px] font-semibold text-white/85">
                  H {temp(f.days[0]?.max ?? 0, unit)}° · L {temp(f.days[0]?.min ?? 0, unit)}°
                </span>
              </span>
            </div>
          </div>
        )}
      </div>

      {f && !changing && (
        <>
          {ageNote(f, w.status === "offline") && (
            <p className="px-1 text-[11px]" style={{ color: "var(--ui-muted)" }}>
              {ageNote(f, w.status === "offline")}
            </p>
          )}
          <div className="rounded-[14px] px-1 py-1" style={{ background: "var(--ui-well)" }}>
            <HourlyStrip f={f} unit={unit} count={24} dense />
          </div>
          <div className="rounded-[14px] px-2.5 py-1" style={{ background: "var(--ui-well)" }}>
            <DailyList f={f} unit={unit} />
          </div>
          <DetailTiles f={f} unit={unit} />
          <div className="flex items-center justify-between px-1 pt-0.5 text-[11px]" style={{ color: "var(--ui-muted)" }}>
            <span>{t("weather.credit")}</span>
            <div className="dock-segmented w-[92px]" role="radiogroup" aria-label={t("weather.units")}>
              {(["c", "f"] as Unit[]).map((u) => (
                <button key={u} type="button" role="radio" aria-checked={unit === u} data-on={unit === u} onClick={() => set("weather.units", u)}>
                  °{u.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
