import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "./agents";
import { friendly } from "./errors";

export interface Place {
  name: string;
  admin: string;
  country: string;
  lat: number;
  lon: number;
}

export interface Forecast {
  place: Place;
  fetchedAt: number;
  utcOffset: number;
  current: { temp: number; feels: number; humidity: number; code: number; isDay: boolean; wind: number; precip: number };
  hours: { time: string; temp: number; code: number; rain: number | null; isDay: boolean }[];
  days: { date: string; code: number; max: number; min: number; rain: number | null; sunrise: string; sunset: string; uv: number | null }[];
  aqi: number | null;
}

export interface WeatherAnswer {
  place: Place | null;
  forecast: Forecast | null;
  status: "ok" | "noplace" | "offline" | "loading";
}

/** What the scene draws. */
export type Sky = "clear" | "few" | "partly" | "overcast" | "fog" | "drizzle" | "rain" | "snow" | "storm";

/** WMO weather code → scene and a plain label. */
export function describe(code: number): { sky: Sky; label: string } {
  if (code === 0) return { sky: "clear", label: "Clear" };
  if (code === 1) return { sky: "few", label: "Mostly clear" };
  if (code === 2) return { sky: "partly", label: "Partly cloudy" };
  if (code === 3) return { sky: "overcast", label: "Cloudy" };
  if (code === 45 || code === 48) return { sky: "fog", label: "Foggy" };
  if (code >= 51 && code <= 57) return { sky: "drizzle", label: "Drizzle" };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { sky: "rain", label: code >= 65 || code === 82 ? "Heavy rain" : code >= 80 ? "Showers" : "Rain" };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { sky: "snow", label: code === 77 ? "Snow grains" : "Snow" };
  if (code >= 95) return { sky: "storm", label: code >= 96 ? "Thunderstorm, hail" : "Thunderstorm" };
  return { sky: "overcast", label: "Cloudy" };
}

/** Time of day for the sky colours: from sunrise/sunset in the place's local time. */
export type DayPart = "day" | "night" | "dawn" | "dusk";

export function dayPart(f: Forecast, nowMs = Date.now()): DayPart {
  const today = f.days[0];
  if (!today?.sunrise || !today.sunset) return f.current.isDay ? "day" : "night";
  const local = placeMinutes(nowMs, f.utcOffset);
  const rise = hm(today.sunrise);
  const set = hm(today.sunset);
  if (Math.abs(local - rise) <= 40) return "dawn";
  if (Math.abs(local - set) <= 40) return "dusk";
  return local > rise && local < set ? "day" : "night";
}

/** Minutes since midnight at the place. */
export function placeMinutes(nowMs: number, utcOffsetSec: number): number {
  const d = new Date(nowMs + utcOffsetSec * 1000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** "2026-12-16T06:12" → minutes since midnight. */
export function hm(iso: string): number {
  const t = iso.split("T")[1] ?? "00:00";
  const [h, m] = t.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** "06:12" in the user's clock style (the time is already the place's local time). */
export function clockOf(iso: string): string {
  const mins = hm(iso);
  const d = new Date(Date.UTC(2000, 0, 1, Math.floor(mins / 60), mins % 60));
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
}

/** "2 PM" for an hourly slot. */
export function hourOf(iso: string): string {
  const mins = hm(iso);
  const d = new Date(Date.UTC(2000, 0, 1, Math.floor(mins / 60)));
  return d.toLocaleTimeString(undefined, { hour: "numeric", timeZone: "UTC" });
}

/** "Tue" (or "Today"). */
export function weekdayOf(date: string, index: number): string {
  if (index === 0) return "Today";
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1)).toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" });
}

export type Unit = "c" | "f";

/**
 * Fahrenheit for the few places that use it (when the setting is Auto). The
 * language alone isn't enough: plenty of people outside the US run Windows in
 * en-US, so the time zone has to agree.
 */
export function unitFor(
  setting: string | undefined,
  locale = typeof navigator === "undefined" ? "en-US" : navigator.language,
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "",
): Unit {
  if (setting === "c" || setting === "f") return setting;
  const region = (locale.split("-")[1] ?? "").toUpperCase();
  if (!["US", "LR", "MM", "BS", "KY", "PW", "FM", "MH"].includes(region)) return "c";
  if (region !== "US") return "f";
  return zone.startsWith("America/") || zone === "Pacific/Honolulu" || zone.startsWith("US/") ? "f" : "c";
}

export function temp(c: number, unit: Unit): number {
  return Math.round(unit === "f" ? (c * 9) / 5 + 32 : c);
}

export function aqiLabel(aqi: number): { label: string; color: string } {
  if (aqi <= 50) return { label: "Good", color: "#34c47c" };
  if (aqi <= 100) return { label: "Moderate", color: "#f5c524" };
  if (aqi <= 150) return { label: "Unhealthy for some", color: "#f59e24" };
  if (aqi <= 200) return { label: "Unhealthy", color: "#ff5a5f" };
  return { label: "Very unhealthy", color: "#a855f7" };
}

export function placeLabel(p: Place): string {
  return [p.name, p.admin && p.admin !== p.name ? p.admin : "", p.country].filter(Boolean).join(", ");
}

/**
 * The forecast, shared by every window through the core (which fetches at
 * most every 20 minutes). Checks back every 5 minutes while mounted.
 */
export function useWeather(active = true) {
  const [answer, setAnswer] = useState<WeatherAnswer>({ place: null, forecast: null, status: "loading" });
  const refresh = useCallback((force = false) => {
    if (!isTauri()) return;
    void invoke<WeatherAnswer>("weather_get", { force })
      .then(setAnswer)
      .catch(() => setAnswer((a) => ({ ...a, status: a.forecast ? "offline" : "noplace" })));
  }, []);
  useEffect(() => {
    if (!active) return;
    refresh();
    const id = window.setInterval(() => refresh(), 5 * 60 * 1000);
    const un = isTauri() ? listen("weather://updated", () => refresh()) : null;
    return () => {
      window.clearInterval(id);
      void un?.then((f) => f());
    };
  }, [refresh, active]);
  return { ...answer, refresh };
}

/** City search with a small debounce, and "Use my location". */
export function usePlaceSearch() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    let alive = true;
    const t = window.setTimeout(() => {
      setBusy(true);
      void invoke<Place[]>("weather_search", { query: q, lang: (navigator.language || "en").split("-")[0] })
        .then((r) => alive && (setResults(r), setError(null)))
        .catch((e: unknown) => alive && setError(friendly(e)))
        .finally(() => alive && setBusy(false));
    }, 280);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [query]);
  const choose = useCallback(async (p: Place) => {
    setError(null);
    try {
      await invoke("weather_set_place", { place: p });
      return true;
    } catch (e) {
      setError(friendly(e));
      return false;
    }
  }, []);
  const locate = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const p = await invoke<Place>("weather_locate");
      await invoke("weather_set_place", { place: p });
      return true;
    } catch (e) {
      setError(friendly(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { query, setQuery, results: query.trim().length < 2 ? null : results, busy, error, choose, locate };
}
