import { describe, expect, it } from "vitest";
import { dayPart, describe as describeCode, hm, placeMinutes, temp, unitFor, type Forecast } from "./weather";

const forecast = (isDay: boolean): Forecast => ({
  place: { name: "Manila", admin: "", country: "PH", lat: 0, lon: 0 },
  fetchedAt: 0,
  utcOffset: 8 * 3600,
  current: { temp: 30, feels: 34, humidity: 70, code: 0, isDay, wind: 5, precip: 0 },
  hours: [],
  days: [{ date: "2026-12-16", code: 0, max: 32, min: 25, rain: 0, sunrise: "2026-12-16T06:12", sunset: "2026-12-16T17:28", uv: 9 }],
  aqi: null,
});

describe("weather", () => {
  it("maps WMO codes to scenes", () => {
    expect(describeCode(0).sky).toBe("clear");
    expect(describeCode(2).sky).toBe("partly");
    expect(describeCode(63).sky).toBe("rain");
    expect(describeCode(82).label).toBe("Heavy rain");
    expect(describeCode(75).sky).toBe("snow");
    expect(describeCode(95).sky).toBe("storm");
    expect(describeCode(48).sky).toBe("fog");
  });

  it("knows dawn, day, dusk and night at the place", () => {
    // 06:20 local = 22:20 UTC the day before.
    const at = (h: number, m: number) => Date.UTC(2026, 11, 16, h - 8, m);
    expect(placeMinutes(at(6, 20), 8 * 3600)).toBe(380);
    expect(dayPart(forecast(true), at(6, 20))).toBe("dawn");
    expect(dayPart(forecast(true), at(12, 0))).toBe("day");
    expect(dayPart(forecast(false), at(17, 40))).toBe("dusk");
    expect(dayPart(forecast(false), at(22, 0))).toBe("night");
    expect(hm("2026-12-16T17:28")).toBe(17 * 60 + 28);
  });

  it("uses Fahrenheit only where people do", () => {
    expect(unitFor("auto", "en-US", "America/Chicago")).toBe("f");
    // en-US Windows in Manila is still Celsius.
    expect(unitFor("auto", "en-US", "Asia/Manila")).toBe("c");
    expect(unitFor("auto", "en-PH")).toBe("c");
    expect(unitFor("auto", "fil")).toBe("c");
    expect(unitFor("f", "en-PH")).toBe("f");
    expect(temp(30, "f")).toBe(86);
    expect(temp(-0.4, "c")).toBe(-0);
  });
});
