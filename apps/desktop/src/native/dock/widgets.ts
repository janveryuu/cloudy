import { livePosition, type MediaState } from "../../lib/media";
import { dayPart, describe, temp, unitFor } from "../../lib/weather";
import { tintToBase } from "../../dock/themes";
import { rgba } from "../canvas";
import type { IconName } from "../icons";
import { clockText } from "../island/clock";
import { weatherGlyph } from "../island/glyph";
import type { DockData } from "./data";
import type { Quill, Zone } from "./ink";
import { wide } from "./ink";
import { ITEM_H, MUSIC_W, type Room } from "./layout";
import type { Word } from "./words";

/** The right half of the full bar, as dock/Widgets.tsx shows it. `y`: the bar's top edge. */

export interface Acts {
  menu: (kind: "tray" | "calendar" | "volume" | "stats" | "weather", room: Room, tab?: string) => void;
  launcher: () => void;
  /** The song, on the island. */
  song: () => void;
  media: (type: "toggle" | "next" | "previous") => void;
  volume: (change: { delta: number } | { toggleMute: true }) => void;
  desktop: () => void;
}

export interface Scene {
  data: DockData;
  act: Acts;
  /** Stat pills in their own colours. */
  colorful: boolean;
  say: (w: Word, vars?: Record<string, number>) => string;
}

const zone = (id: string, room: Room, y: number, more: Partial<Zone> = {}): Zone => ({ id, x: room.x, y: y + 6, w: room.w, h: ITEM_H, ...more });
const NUM = 12;
const STRONG = 600;
/** Room for three digits, so the bar holds still while numbers change. */
const digits = () => wide("000", NUM, STRONG);

export function search(p: Quill, room: Room, y: number, s: Scene): void {
  p.well(zone("search", room, y, { click: s.act.launcher }), 18, () => {
    const { muted } = p.inks.now;
    p.icon("search", p.put(room, 12, 14) + 7, y + 24, 14, muted, 2.2);
    const label = s.say("search.placeholder");
    const w = Math.min(130, wide(label, 12.5, 400));
    p.text(label, p.put(room, 34, w), y + 24, 12.5, 400, muted, 130);
  }, 0.02);
}

// ------------------------------------------------------------------ music

const ART = 24;

export function music(p: Quill, room: Room, y: number, here: number, s: Scene): void {
  const { media: m, art } = s.data;
  const pill = { x: room.x + (room.w - MUSIC_W) / 2, w: MUSIC_W };
  const top = y + 6;
  const base = tintToBase(art?.tint ?? null);
  p.zone(zone("music", pill, y, { hint: m.title, click: s.act.song }));
  p.within(room.x, top, room.w, ITEM_H, 0, () => {
    p.ctx.globalAlpha *= Math.min(1, here);
    p.within(pill.x, top, MUSIC_W, ITEM_H, 12, () => {
      p.box(pill.x, top, MUSIC_W, ITEM_H, 0, base);
      if (art?.soft.length) {
        const size = MUSIC_W * 1.5;
        p.ctx.save();
        p.ctx.globalAlpha *= 0.7;
        p.ctx.stamp(art.soft[0]!, 0, 0, art.soft[1]!, art.soft[2]!, pill.x + (MUSIC_W - size) / 2, y + 24 - size / 2, size, size);
        p.ctx.restore();
      }
      veil(p, pill, top, base);
      words(p, pill, top, m, art?.picture ?? [], s);
      buttons(p, pill, top, m, s);
    });
  });
}

/** From the cover's colour to a light shade, over the blurred cover. */
function veil(p: Quill, pill: Room, top: number, base: string): void {
  const [from, to] = p.mirrored ? [pill.x + pill.w, pill.x] : [pill.x, pill.x + pill.w];
  const g = p.ctx.createLinearGradient(from, 0, to, 0);
  const [r, gr, b] = rgba(base);
  // CSS mixes colours by how much of them shows; a few steps in between do the same.
  for (let i = 0; i <= 4; i++) {
    const k = i / 4;
    const a = 1 - k + 0.08 * k;
    const c = (v: number) => Math.round((v * (1 - k)) / a);
    g.addColorStop(k * 0.7, `rgba(${c(r)},${c(gr)},${c(b)},${a.toFixed(3)})`);
  }
  g.addColorStop(1, "rgba(0,0,0,0.2)");
  p.ctx.fillStyle = g;
  p.ctx.fillRect(pill.x, top, pill.w, ITEM_H);
}

function words(p: Quill, pill: Room, top: number, m: MediaState, cover: number[], s: Scene): void {
  const [id, pw = 0, ph = 0] = cover;
  if (id !== undefined) {
    const x = p.put(pill, 6, ART);
    p.ctx.shadow(x, top + 7, ART, ART, 4, "rgba(0,0,0,0.35)");
    const side = Math.min(pw, ph);
    p.within(x, top + 6, ART, ART, 6, () => p.ctx.stamp(id, (pw - side) / 2, (ph - side) / 2, side, side, x, top + 6, ART, ART));
  }
  const start = id === undefined ? 8 : 6 + ART + 8;
  const most = pill.w - 80 - start;
  const title = m.title || s.say("player.unknown");
  const write = (t: string, o: number, w: number, line: number, size: number, weight: number, color: string) => p.text(t, p.put(pill, start + o, w), top + line, size, weight, color, w + 0.5);
  write(title, 0, Math.min(most, wide(title, 12, 600)), 11.5, 12, 600, "#ffffff");
  const sub = m.artist || m.album || m.app;
  const badge = m.app && m.app !== sub ? m.app.toUpperCase() : "";
  const badgeW = badge ? wide(badge, 9, 700) + 8 : 0;
  const subW = Math.max(0, Math.min(most - (badge ? badgeW + 6 : 0), wide(sub, 10.5, 400)));
  if (subW > 4) write(sub, 0, subW, 25.5, 10.5, 400, "rgba(255,255,255,0.75)");
  if (badge && badgeW <= most) {
    const x = p.put(pill, start + subW + (subW ? 6 : 0), badgeW);
    p.box(x, top + 19, badgeW, 13, 4, "rgba(255,255,255,0.18)");
    p.text(badge, x + 4, top + 25.5, 9, 700, "rgba(255,255,255,0.9)");
  }
  const track = most - 4;
  p.box(p.put(pill, start, track), top + 35, track, 2, 1, "rgba(255,255,255,0.2)");
  const done = m.durationMs > 0 ? Math.min(1, livePosition(m) / m.durationMs) * track : 0;
  if (done > 0) p.box(p.put(pill, start, done), top + 35, done, 2, 1, "rgba(255,255,255,0.85)");
  // The line grows less than a pixel in this time.
  if (m.playing && m.durationMs > 0) p.again(Math.max(500, m.durationMs / track));
}

function buttons(p: Quill, pill: Room, top: number, m: MediaState, s: Scene): void {
  const one = (id: "previous" | "toggle" | "next", o: number, icon: IconName, size: number, nudge = 0) => {
    const x = p.put(pill, o, 24);
    const { over, down } = p.zone({ id: `music-${id}`, x, y: top + 6, w: 24, h: 24, click: () => s.act.media(id) });
    const [cx, cy] = [x + 12, top + 18];
    p.at(cx, cy, 1 - 0.1 * p.glide(`press:${id}`, down ? 1 : 0, 150), 1, () => {
      if (id === "toggle") {
        p.ctx.shadow(cx - 8, cy - 6, 16, 16, 8, "rgba(47,107,255,0.7)");
        p.dot(cx, cy, 12, "#2f6bff");
      } else {
        const k = p.glide(`wash:${id}`, over ? 1 : 0, 150);
        if (k > 0) p.dot(cx, cy, 12, `rgba(255,255,255,${(0.15 * k).toFixed(3)})`);
      }
      p.solid(icon, cx + nudge, cy, size, id === "toggle" ? "#ffffff" : "rgba(255,255,255,0.9)");
    });
  };
  one("previous", pill.w - 80, "skipBack", 13);
  one("toggle", pill.w - 54, m.playing ? "pause" : "play", 11, m.playing ? 0 : 1);
  one("next", pill.w - 28, "skipForward", 13);
}

// ---------------------------------------------------------------- weather

const degrees = ({ settings: s, machine: m, forecast: f }: DockData) => (f ? `${temp(f.current.temp, unitFor(s["weather.units"], m.locale, m.usZone ? "US/Local" : ""))}°` : "");

export function weatherWidth(s: Scene): number {
  return s.data.forecast === undefined ? 58 : 46 + wide(degrees(s.data) || s.say("weather.short"), NUM, STRONG);
}

export function weather(p: Quill, room: Room, y: number, s: Scene): void {
  const f = s.data.forecast;
  const info = f ? describe(f.current.code) : null;
  const hint = f && info ? [f.place?.name, info.label].filter(Boolean).join(" · ") : s.say("weather.setup");
  p.well(zone("weather", room, y, { hint, click: () => s.act.menu("weather", room) }), 18, () => {
    if (f === undefined) return p.shimmer(p.put(room, 8, 40), y + 14, 40, 20, 8, p.inks.now.well, p.inks.now.hover);
    weatherGlyph(p, info?.sky ?? "partly", !!f && dayPart(f) === "night", p.put(room, 8, 22) + 11, y + 24, 22);
    const text = degrees(s.data) || s.say("weather.short");
    p.text(text, p.put(room, 36, wide(text, NUM, STRONG)), y + 24, NUM, STRONG, p.inks.now.text);
  });
}

// ------------------------------------------------------------------ load

interface Stat {
  id: "cpu" | "gpu" | "ram" | "volume";
  icon: IconName;
  color?: string;
  /** Nothing yet: a placeholder. */
  value: string | null;
  w: number;
}

export function stats(s: Scene): Stat[] {
  const now = s.data.stats;
  const volume = now?.volume ?? 0;
  const some = (n: number | null | undefined) => (n == null ? null : `${n}%`);
  const own = (c: string) => (s.colorful ? { color: c } : {});
  const all: Omit<Stat, "w">[] = [
    { id: "cpu", icon: "cpu", ...own("#3b82f6"), value: some(now?.cpu) },
    ...(!now || now.gpu !== null ? [{ id: "gpu", icon: "gpu", ...own("#a855f7"), value: some(now?.gpu) } as const] : []),
    { id: "ram", icon: "memory", ...own("#22b36b"), value: some(now?.ram) },
    {
      id: "volume",
      icon: now?.muted ? "volumeX" : volume === 0 ? "volume" : volume < 34 ? "volume1" : "volume2",
      ...(now?.muted ? { color: "#e5484d" } : {}),
      value: !now ? "—" : now.muted ? s.say("stats.off") : `${volume}%`,
    },
  ];
  return all.map((a) => ({ ...a, w: 40 + Math.max(digits(), wide(a.value ?? "", NUM, STRONG)) }));
}

export function stat(p: Quill, one: Stat, room: Room, y: number, s: Scene): void {
  const { act } = s;
  const more: Partial<Zone> =
    one.id === "volume"
      ? {
          hint: s.say("stats.volumeHint"),
          click: () => act.menu("volume", room),
          middle: () => act.volume({ toggleMute: true }),
          wheel: (up) => act.volume({ delta: up ? 0.02 : -0.02 }),
        }
      : { click: () => act.menu("stats", room, one.id) };
  p.well(zone(one.id, room, y, more), 18, () => {
    p.icon(one.icon, p.put(room, 10, 14) + 7, y + 24, 14, one.color ?? p.inks.now.muted, 2.1);
    const space = room.w - 40;
    if (one.value === null) return p.shimmer(p.put(room, 30, space), y + 18, space, 12, 6, p.inks.now.well, p.inks.now.hover);
    const w = wide(one.value, NUM, STRONG);
    p.text(one.value, p.put(room, 30 + space - w, w), y + 24, NUM, STRONG, p.inks.now.text);
  });
}

// ------------------------------------------------------------- the far end

export function net(p: Quill, room: Room, y: number, s: Scene): void {
  const wifi = s.data.wifi;
  if (!wifi) return;
  const { muted, text } = p.inks.now;
  const [cx, cy] = [room.x + room.w / 2, y + 24];
  p.bare(zone("net", room, y, { hint: s.say("net.glyph"), click: () => s.act.menu("tray", room) }), 12, () => {
    if (wifi.wired && wifi.signal === null) return p.icon("cable", cx, cy, 14, muted, 2.2);
    if (!wifi.on || wifi.signal === null) return p.icon("wifiOff", cx, cy, 14, muted, 2.2);
    const level = wifi.signal > 75 ? 4 : wifi.signal > 50 ? 3 : wifi.signal > 25 ? 2 : 1;
    p.at(cx, cy, 1, 0.3, () => p.icon("wifi", cx, cy, 15, muted, 2.2));
    const cut = (4 - level) * 0.22 * 15;
    p.within(cx - 7.5, cy - 7.5 + cut, 15, 15 - cut, 0, () => p.icon("wifi", cx, cy, 15, text, 2.2));
  });
}

export function tray(p: Quill, room: Room, y: number, s: Scene): void {
  p.bare(zone("tray", room, y, { click: () => s.act.menu("tray", room) }), 12, () => p.icon("chevronUp", room.x + room.w / 2, y + 24, 15, p.inks.now.muted, 2.4));
}

export function clock(p: Quill, room: Room, y: number, s: Scene): void {
  const mid = (t: string, size: number, weight: number, line: number, color: string) => p.text(t, room.x + (room.w - Math.min(room.w, wide(t, size, weight))) / 2, y + line, size, weight, color, room.w);
  p.bare(zone("clock", room, y, { click: () => s.act.menu("calendar", room) }), 12, () => {
    mid(clockText(s.data.machine.clock, new Date()), 12, 600, 15.5, p.inks.now.text);
    mid(s.data.date, 10.5, 400, 33.5, p.inks.now.muted);
  });
}

export function desktop(p: Quill, room: Room, y: number, s: Scene): void {
  const { over } = p.zone(zone("desktop", room, y, { click: s.act.desktop }));
  const h = 18 + 6 * p.glide("desktop", over ? 1 : 0, 150);
  p.box(room.x + 4.5, y + 24 - h / 2, 3, h, 1.5, p.inks.now.divider);
}
