import type { Sky } from "../../lib/weather";
import { NativePath, type NativeContext } from "../canvas";

/** The weather icon of components/weather/WeatherGlyph.tsx, standing still. */

const MOON = new NativePath("M20.5 6.5a10 10 0 1 0 5 15.4A8 8 0 0 1 20.5 6.5Z");
const CLOUD_SMALL = new NativePath("M14 25h10.5a4.5 4.5 0 0 0 .4-9 6 6 0 0 0-11.4 1.6A3.8 3.8 0 0 0 14 25Z");
const CLOUD = new NativePath("M9.5 24.5h14a5 5 0 0 0 .6-10 7.2 7.2 0 0 0-13.7 2A4.1 4.1 0 0 0 9.5 24.5Z");
const BOLT = new NativePath("M17.5 21 13.8 27h3l-1.4 4.5 4.6-6.6h-3.2l1.5-3.9Z");

const lines = (all: number[][]) => {
  const p = new NativePath();
  for (const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] of all) {
    p.moveTo(x1, y1);
    p.lineTo(x2, y2);
  }
  return p;
};
const RAYS = lines(
  Array.from({ length: 8 }, (_, i) => {
    const [c, s] = [Math.cos((i / 4) * Math.PI), Math.sin((i / 4) * Math.PI)];
    return [16 + c * 10.5, 16 + s * 10.5, 16 + c * 13.5, 16 + s * 13.5];
  }),
);
const DROPS = [11, 16, 21].map((x) => [x, 26.5, x - 1, 29.5]);
const FOG = lines([[6, 12, 24, 12], [9, 17, 27, 17], [5, 22, 21, 22]]);

export function weatherGlyph(pen: { ctx: NativeContext }, sky: Sky, night: boolean, x: number, y: number, size: number): void {
  const c = pen.ctx;
  c.save();
  c.translate(x - size / 2, y - size / 2);
  c.scale(size / 32, size / 32);
  c.lineCap = "round";
  const stroke = (p: NativePath, color: string, line: number) => {
    c.strokeStyle = color;
    c.lineWidth = line;
    c.stroke(p);
  };
  if (sky === "clear" || sky === "few" || sky === "partly") {
    c.save();
    if (sky !== "clear") {
      c.translate(-4, -4);
      c.scale(0.8, 0.8);
    }
    if (night) {
      c.translate(-2, 1);
      const g = c.createRadialGradient(14.5, 13.6, 0, 14.5, 13.6, 13.5);
      g.addColorStop(0, "#fffdf0");
      g.addColorStop(1, "#cfd6ea");
      c.fillStyle = g;
      c.fill(MOON);
    } else {
      const glow = c.createRadialGradient(16, 16, 0, 16, 16, 11);
      glow.addColorStop(0, "rgba(255,200,60,.6)");
      glow.addColorStop(0.62, "rgba(255,200,60,.42)");
      glow.addColorStop(1, "rgba(255,200,60,0)");
      c.fillStyle = glow;
      c.beginPath();
      c.arc(16, 16, 11, 0, Math.PI * 2);
      c.fill();
      stroke(RAYS, "#ffc73a", 2.2);
      const g = c.createRadialGradient(14.52, 13.78, 0, 14.52, 13.78, 10.36);
      g.addColorStop(0, "#fff6c9");
      g.addColorStop(0.55, "#ffd44f");
      g.addColorStop(1, "#ffa726");
      c.fillStyle = g;
      c.beginPath();
      c.arc(16, 16, 7.4, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }
  if (sky !== "clear" && sky !== "fog") {
    const dark = sky === "storm" || sky === "rain";
    const g = c.createLinearGradient(0, sky === "few" ? 13 : 9.4, 0, 25);
    g.addColorStop(0, dark ? "#c9cfdb" : "#ffffff");
    g.addColorStop(1, dark ? "#7d8698" : "#d3dcea");
    c.fillStyle = g;
    c.fill(sky === "few" ? CLOUD_SMALL : CLOUD);
  }
  if (sky === "rain" || sky === "drizzle" || sky === "storm") stroke(lines(DROPS.slice(0, sky === "drizzle" ? 2 : 3)), "#5fb4ff", 1.8);
  if (sky === "storm") {
    c.fillStyle = "#ffd23f";
    c.fill(BOLT);
    stroke(BOLT, "#e6a400", 0.5);
  }
  if (sky === "snow")
    for (const fx of [11, 16, 21]) {
      c.beginPath();
      c.arc(fx, 28, 1.5, 0, Math.PI * 2);
      c.fillStyle = "#eaf4ff";
      c.fill();
      c.strokeStyle = "#9cc6ff";
      c.lineWidth = 0.5;
      c.stroke();
    }
  if (sky === "fog") stroke(FOG, night ? "#b9c3dc" : "#a5b0bf", 2.2);
  c.restore();
}
