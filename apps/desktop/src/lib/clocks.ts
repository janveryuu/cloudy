import { useCallback, useEffect, useState } from "react";

const KEY = "cloudy.clocks";
const DEFAULT_EXTRA = ["Asia/Tokyo", "Europe/London"];

export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** "Asia/Manila" → "Manila", "America/New_York" → "New York". */
export function cityName(zone: string): string {
  const last = zone.split("/").pop() ?? zone;
  return last.replace(/_/g, " ");
}

/** "UTC+8", "UTC−3:30" for a zone at a given instant. */
export function utcOffset(zone: string, at = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value;
    if (!part) return "";
    return part.replace("GMT", "UTC").replace("-", "−") || "UTC";
  } catch {
    return "";
  }
}

export interface ClockParts {
  weekdayDate: string;
  hm: string;
  period: string;
}

export function clockParts(zone: string, at = new Date()): ClockParts {
  const time = new Intl.DateTimeFormat(undefined, {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(at);
  const hm = time
    .filter((p) => p.type === "hour" || p.type === "minute" || p.type === "literal")
    .map((p) => p.value)
    .join("")
    .trim();
  const period = time.find((p) => p.type === "dayPeriod")?.value.toLowerCase() ?? "";
  const weekdayDate = new Intl.DateTimeFormat(undefined, {
    timeZone: zone,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(at);
  return { weekdayDate, hm, period };
}

function readZones(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(v) && v.every((z) => typeof z === "string")) return v.slice(0, 5);
  } catch {
    // fall through
  }
  return [localZone(), ...DEFAULT_EXTRA];
}

/** World clock list (first entry is the user's own zone) and the selected zone. */
export function useClocks() {
  const [zones, setZones] = useState<string[]>(readZones);
  const [selected, setSelected] = useState(0);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    // Tick on the minute boundary, then every 15 s to stay exact after sleep.
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const save = useCallback((next: string[]) => {
    setZones(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // non-fatal
    }
  }, []);

  return { zones, selected: Math.min(selected, zones.length - 1), setSelected, now, save };
}
