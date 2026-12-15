/**
 * Small, glossy weather icons for the hourly strip, the dock chip and the
 * island pill. `animated` brings them to life (turning rays, falling drops);
 * leave it off where many sit side by side.
 */
import { memo, useId } from "react";
import "./weather.css";
import type { Sky } from "../../lib/weather";

export const WeatherGlyph = memo(function WeatherGlyph({ sky, night = false, size = 22, animated = false }: { sky: Sky; night?: boolean; size?: number; animated?: boolean }) {
  const id = useId();
  const sunOrMoon = sky === "clear" || sky === "few" || sky === "partly";
  const cloudy = sky !== "clear";
  const dark = sky === "storm" || sky === "rain";
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={`shrink-0 overflow-visible ${animated ? "wg-anim" : ""}`} aria-hidden>
      <defs>
        <radialGradient id={`${id}s`} cx="40%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#fff6c9" />
          <stop offset="55%" stopColor="#ffd44f" />
          <stop offset="100%" stopColor="#ffa726" />
        </radialGradient>
        <radialGradient id={`${id}m`} cx="40%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#fffdf0" />
          <stop offset="100%" stopColor="#cfd6ea" />
        </radialGradient>
        <linearGradient id={`${id}c`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={dark ? "#c9cfdb" : "#ffffff"} />
          <stop offset="100%" stopColor={dark ? "#7d8698" : "#d3dcea"} />
        </linearGradient>
      </defs>
      {sunOrMoon &&
        (night ? (
          <g transform={sky === "clear" ? "translate(0 0)" : "translate(-4 -4) scale(0.8)"}>
            <path d="M20.5 6.5a10 10 0 1 0 5 15.4A8 8 0 0 1 20.5 6.5Z" fill={`url(#${id}m)`} style={{ filter: "drop-shadow(0 0 2px rgb(220 230 255 / 0.8))" }} transform="translate(-2 1)" />
          </g>
        ) : (
          <g transform={sky === "clear" ? "translate(0 0)" : "translate(-4 -4) scale(0.8)"}>
            <g className="wg-rays" stroke="#ffc73a" strokeWidth={2.2} strokeLinecap="round">
              {Array.from({ length: 8 }, (_, i) => {
                const a = (i / 8) * Math.PI * 2;
                return <line key={i} x1={16 + Math.cos(a) * 10.5} y1={16 + Math.sin(a) * 10.5} x2={16 + Math.cos(a) * 13.5} y2={16 + Math.sin(a) * 13.5} />;
              })}
            </g>
            <circle cx="16" cy="16" r="7.4" fill={`url(#${id}s)`} style={{ filter: "drop-shadow(0 0 3px rgb(255 200 60 / 0.7))" }} />
          </g>
        ))}
      {cloudy && sky !== "fog" && (
        <g className="wg-cloud" style={{ filter: "drop-shadow(0 1.5px 1.5px rgb(0 0 0 / 0.25))" }}>
          <path
            d={sky === "few" ? "M14 25h10.5a4.5 4.5 0 0 0 .4-9 6 6 0 0 0-11.4 1.6A3.8 3.8 0 0 0 14 25Z" : "M9.5 24.5h14a5 5 0 0 0 .6-10 7.2 7.2 0 0 0-13.7 2A4.1 4.1 0 0 0 9.5 24.5Z"}
            fill={`url(#${id}c)`}
          />
        </g>
      )}
      {(sky === "rain" || sky === "drizzle" || sky === "storm") && (
        <g stroke="#5fb4ff" strokeWidth={1.8} strokeLinecap="round">
          {[11, 16, 21].slice(0, sky === "drizzle" ? 2 : 3).map((x, i) => (
            <line key={x} className="wg-drop" x1={x} y1={26.5} x2={x - 1} y2={29.5} style={{ ["--delay" as string]: `${-i * 0.35}s` }} />
          ))}
        </g>
      )}
      {sky === "storm" && <path className="wg-bolt" d="M17.5 21 13.8 27h3l-1.4 4.5 4.6-6.6h-3.2l1.5-3.9Z" fill="#ffd23f" stroke="#e6a400" strokeWidth={0.5} />}
      {sky === "snow" && (
        <g fill="#eaf4ff" stroke="#9cc6ff" strokeWidth={0.5}>
          {[11, 16, 21].map((x, i) => (
            <circle key={x} className="wg-drop" cx={x} cy={28} r={1.5} style={{ ["--delay" as string]: `${-i * 0.4}s` }} />
          ))}
        </g>
      )}
      {sky === "fog" && (
        <g stroke={night ? "#b9c3dc" : "#a5b0bf"} strokeWidth={2.2} strokeLinecap="round">
          <line x1="6" y1="12" x2="24" y2="12" />
          <line x1="9" y1="17" x2="27" y2="17" />
          <line x1="5" y1="22" x2="21" y2="22" />
        </g>
      )}
    </svg>
  );
});
