import { WeatherScene } from "../components/weather/WeatherScene";
import { WeatherGlyph } from "../components/weather/WeatherGlyph";
import type { DayPart, Sky } from "../lib/weather";

const CASES: [Sky, DayPart][] = [
  ["clear", "day"],
  ["partly", "day"],
  ["overcast", "day"],
  ["rain", "day"],
  ["storm", "day"],
  ["snow", "day"],
  ["fog", "day"],
  ["partly", "dawn"],
  ["clear", "dusk"],
  ["rain", "night"],
  ["partly", "night"],
  ["drizzle", "dusk"],
];

/** Dev only (?window=wxlab): every sky at once, for checking the scenes by eye. */
export function WeatherLab() {
  return (
    <div className="grid grid-cols-4 gap-3 bg-neutral-900 p-4">
      {CASES.map(([sky, part]) => (
        <figure key={`${sky}-${part}`} className="overflow-hidden rounded-[16px]">
          <WeatherScene sky={sky} part={part} className="h-[150px] w-full" />
          <figcaption className="flex items-center gap-2 bg-neutral-800 px-2 py-1 text-[12px] text-white">
            <WeatherGlyph sky={sky} night={part === "night"} size={20} animated />
            {sky} · {part}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
