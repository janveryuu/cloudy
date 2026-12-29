import antigravity from "../../assets/agents/native/antigravity.png";
import claude from "../../assets/agents/native/claude.png";
import codex from "../../assets/agents/native/codex.png";
import gemini from "../../assets/agents/native/gemini.png";
import { projectName, shortElapsed, stepLabel, workKey, workedFor, type Activity } from "../../island/activity";
import type { BtDevice, Popup } from "../../island/popups";
import { PAGES, SHELF_H, type Page } from "../../island/sizes";
import { barScale, breath } from "../../island/steps";
import { AGENT_LABEL, type AgentId, type PetFocus } from "../../lib/agents";
import { formatClock, type FocusState } from "../../lib/focus";
import { fpsColor, type GameState } from "../../lib/gamemode";
import type { MediaState } from "../../lib/media";
import { HEAT_COLOR, heat, type Snapshot } from "../../lib/sensors";
import type { Sky } from "../../lib/weather";
import { host } from "../canvas";
import { PAGE_ICON, type IconName } from "../icons";
import { eased, sprung } from "../motion";
import { clockText, restingClock } from "./clock";
import { weatherGlyph } from "./glyph";
import { mixed, type Pen } from "./pen";

/**
 * What the resting island shows, drawn without a browser. Each view fills a
 * box of the given size. The same layouts as LiveActivity.tsx, PopupViews.tsx
 * and GameHud: sizes in window units, 16 to a rem.
 */

/** Files, icons and buttons the views reach the rest of the island through. */
export interface Actions {
  /** A small picture that may take a moment: undefined while it loads, null when there is none. */
  icon(key: string): string | null | undefined;
  thumbnail(path: string, size: number): string | null | undefined;
  dismiss(): void;
  shelf(paths: string[]): void;
  /** Runs a request. `then` puts the popup away; what goes wrong shows as its note. */
  run(name: string, args: Record<string, unknown>, then?: "dismiss" | { note: string }): void;
}

export interface World {
  clock: string;
  /** The desktop pet while it may peek out of the island. */
  face: ((pen: Pen, focus: PetFocus, x: number, y: number, size: number, alpha: number) => void) | null;
  weather: { sky: Sky; night: boolean; temp: string } | null;
  lyric: string | null;
  popup: { until: number | null; left: number; note: string | null };
  sensors: Snapshot | null;
  act: Actions;
}

const LOGO: Record<AgentId, string> = { claude, codex, gemini, antigravity };
const GREEN = "#34c47c";
const POP = [520, 26] as const;

function mark(p: Pen, agent: AgentId, x: number, y: number, size: number): void {
  p.image(LOGO[agent], x - size / 2, y - size / 2, size, size, 0, false);
}

// ------------------------------------------------------------------- rows

const ROW = 12.48;

function idle(p: Pen, w: number, h: number, world: World): void {
  const mid = h / 2;
  const b = p.calm ? 0 : breath(p.now / 1000, 3.6);
  if (!p.calm) p.again(250);
  p.at(18.5, mid, 1 - 0.1 * b, 1 - 0.28 * b, () => {
    const c = p.ctx;
    const glow = c.createRadialGradient(18.5, mid, 0, 18.5, mid, 13);
    for (const [at, a] of [[0.49, 0], [0.5, 0.19], [0.6, 0.13], [0.7, 0.077], [0.8, 0.036], [0.9, 0.014], [1, 0]] as const) glow.addColorStop(at, `rgba(48,209,88,${a})`);
    c.fillStyle = glow;
    c.beginPath();
    c.arc(18.5, mid, 13, 0, Math.PI * 2);
    c.fill();
    p.circle(18.5, mid, 5.25, 2.5, "#30d158");
  });
  const now = new Date();
  p.again(60_000 - (now.getTime() % 60_000) + 20);
  const time = restingClock(world.clock, now);
  p.text(time, (w - p.width(time, 13.12, 700)) / 2, mid, 13.12, 700, p.skin.text);
  if (!world.weather) return;
  const { sky, night, temp } = world.weather;
  const x = w - 12 - p.width(temp, 13.12, 700);
  const k = p.entry(0, 250, (ms) => eased(ms, 250));
  p.at(0, 0, 1, k, () => {
    weatherGlyph(p, sky, night, x - 4 - 7.5 + (1 - k) * 4, mid, 15);
    p.text(temp, x + (1 - k) * 4, mid, 13.12, 700, p.skin.text);
  });
}

/** Equaliser bars standing on the row, their right edge at `right`. */
function bars(p: Pen, right: number, mid: number): number {
  if (!p.calm) p.again(160);
  for (let i = 0; i < 4; i++) {
    const tall = 12 * (p.calm ? 0.6 : barScale(p.now / 1000, i));
    p.box(right - 16 + i * 4.5, mid + 6 - tall, 2.5, tall, 1.25, p.skin.text);
  }
  return right - 16;
}

/** The pet peeking out with the agent's mark on it, or the mark alone. Returns where the text starts. */
function agentFace(p: Pen, world: World, focus: PetFocus, mid: number): number {
  if (!world.face) {
    mark(p, focus.agent, 22, mid, 16);
    return 38;
  }
  const up = p.entry(0, 500, (ms) => (ms === Infinity ? 1 : sprung(ms, 420, 22)));
  p.within(10, mid - 12, 24, 24, 0, () => world.face?.(p, focus, 10, mid - 12 + (1 - up) * 14, 24, Math.min(1, up)));
  p.dot(30, mid + 8, 6, p.skin.base);
  mark(p, focus.agent, 30, mid + 8, 10);
  return 42;
}

function needsYou(p: Pen, w: number, h: number, world: World, focus: PetFocus): void {
  const x = agentFace(p, world, focus, h / 2);
  p.text(`${AGENT_LABEL[focus.agent]} needs you`, x, h / 2, ROW, 600, p.skin.text, w - 30 - x);
  const b = p.calm ? 0 : breath(p.now / 1000, 2);
  if (!p.calm) p.again(200);
  p.dot(w - 18, h / 2, 4, mixed("#ff4d5e", 1 - 0.5 * b));
}

function working(p: Pen, w: number, h: number, world: World, focus: PetFocus, tool: string | null | undefined): void {
  const mid = h / 2;
  const x = agentFace(p, world, focus, mid);
  let right = bars(p, w - 14, mid);
  const elapsed = workedFor(workKey(focus), true);
  if (elapsed !== null) {
    const s = shortElapsed(elapsed);
    right -= 12 + p.width(s, 11.2, 600);
    p.text(s, right, mid, 11.2, 600, p.skin.muted);
  }
  const most = right - 8 - x;
  p.text(projectName(focus), x, mid - 5.21, ROW, 600, p.skin.text, most);
  const step = stepLabel(tool);
  const k = eased(Math.min(p.changed("step", step).ms, p.calm ? Infinity : p.age), 250);
  if (k < 1) p.again(0);
  p.at(0, 0, 1, k, () => void p.text(step, x, mid + 6.55 + (1 - k) * 3, 9.92, 500, p.skin.muted, most));
}

function done(p: Pen, w: number, h: number, world: World, focus: PetFocus): void {
  const mid = h / 2;
  const x = agentFace(p, world, focus, mid);
  const elapsed = workedFor(workKey(focus), false);
  p.text(`${projectName(focus)} is done${elapsed !== null && elapsed > 1000 ? ` · ${shortElapsed(elapsed)}` : ""}`, x, mid, ROW, 600, p.skin.text, w - 38 - x);
  const grow = p.entry(100, 900, (ms) => (ms === Infinity ? 1 : sprung(ms, 600, 18)));
  p.at(w - 22, mid, grow, 1, () => {
    p.dot(w - 22, mid, 8, "#3ccf7a");
    p.icon("check", w - 22, mid, 11, "#ffffff", 3.4);
    // A small burst of sparks as the check lands.
    const k = p.entry(150, 550, (ms) => eased(ms, 550));
    if (k < 1) for (let i = 0; i < 6; i++) p.dot(w - 22 + Math.cos((i / 3) * Math.PI) * 12 * k, mid + Math.sin((i / 3) * Math.PI) * 12 * k, 2, mixed("#3ccf7a", 1 - k));
  });
}

function focusTimer(p: Pen, w: number, h: number, state: FocusState): void {
  const left = state.running && state.endsAt ? Math.max(0, state.endsAt - Date.now()) : state.remainingMs;
  if (state.running && left > 0) p.again((left % 1000) + 5);
  p.icon("timer", 21.5, h / 2, 15, "#ff9a5c");
  p.text(state.phase === "work" ? "Focus" : "Break", 37, h / 2, ROW, 600, p.skin.text);
  const time = formatClock(left);
  p.text(time, w - 14 - p.width(time, ROW, 600), h / 2, ROW, 600, p.skin.text);
}

/** The line being sung rolls up as the song goes; without synced lyrics, the title and artist. */
function music(p: Pen, w: number, h: number, world: World, media: MediaState): void {
  const mid = h / 2;
  const c = p.ctx;
  const art = media.artwork;
  const pop = Math.min(p.calm ? Infinity : p.age, p.changed("art", art ?? "").ms);
  const grow = pop > 700 ? 1 : sprung(pop, ...POP);
  if (pop <= 700) p.again(0);
  let there = false;
  p.at(21, mid, art ? 0.6 + 0.4 * grow : 1, art ? grow : 1, () => {
    if (!art) return;
    c.shadow(8, mid - 12, 26, 26, 4, "rgba(0,0,0,.35)");
    there = p.image(art, 8, mid - 13, 26, 26, 7);
  });
  if (!there) {
    p.box(8, mid - 13, 26, 26, 7, p.fg(0.15));
    p.icon("music2", 21, mid, 13, p.skin.muted, 2.4);
  }
  const right = bars(p, w - 14, mid) - 10;
  const line = world.lyric;
  const text = (line ? "+" : "-") + (line || [media.title, media.artist].filter(Boolean).join(" · "));
  const { was, ms } = p.changed("line", text);
  const at = ms > 450 ? 1 : sprung(ms, 420, 34);
  if (ms <= 450) p.again(0);
  const say = (s: string, y: number, alpha: number) =>
    p.at(0, 0, 1, alpha, () => void p.text(s.slice(1), 44, mid + y, 12.8, s[0] === "+" ? 700 : 600, s[0] === "+" ? p.skin.text : p.skin.muted, right - 44));
  p.within(44, 0, right - 44, h, 0, () => {
    if (was && at < 1) say(was, -16 * at, 1 - at);
    say(text, 16 * (1 - at), at);
  });
}

// ----------------------------------------------------------------- popups

function compact(p: Pen, w: number, h: number, icon: { name: IconName; color: string; size?: number }, text: string, lead = "", trailing = 0): void {
  const size = icon.size ?? 15;
  p.icon(icon.name, 16 + size / 2, h / 2, size, icon.color);
  let x = 26 + size;
  const end = w - 16 - trailing - (trailing ? 10 : 0);
  if (lead) x += p.text(`${lead} `, x, h / 2, ROW, 600, p.skin.muted);
  p.text(text, x, h / 2, ROW, 600, p.skin.text, end - x);
}

function meter(p: Pen, x: number, mid: number, w: number, h: number, part: number, color: string): void {
  p.box(x, mid - h / 2, w, h, h / 2, p.fg(0.15));
  if (part > 0) p.within(x, mid - h / 2, w, h, h / 2, () => p.box(x, mid - h / 2, w * Math.min(1, part), h, h / 2, color));
}

type Of<K extends Popup["body"]["kind"]> = Extract<Popup["body"], { kind: K }>;

function hud(p: Pen, w: number, h: number, { hud }: Of<"hud">): void {
  const muted = hud.kind === "volume" && hud.muted;
  p.icon(hud.kind === "brightness" ? "sun" : muted || hud.value === 0 ? "volumeX" : hud.value < 0.5 ? "volume1" : "volume2", 24, h / 2, 16, p.skin.text);
  meter(p, 42, h / 2, w - 104, 6, p.follow("level", hud.value, { stiffness: 700, damping: 45, mass: 1 }), muted ? p.fg(0.35) : p.skin.text);
  const s = muted ? "Muted" : `${Math.round(hud.value * 100)}`;
  p.text(s, w - 16 - p.width(s, ROW, 600), h / 2, ROW, 600, p.skin.text);
}

function power(p: Pen, w: number, h: number, { power: { plugged, percent } }: Of<"power">): void {
  const full = plugged && percent === 100;
  const text = percent === null ? "" : `${percent}%`;
  const room = text ? 46 + p.width(text, ROW, 600) : 0;
  compact(p, w, h, { name: plugged ? (full ? "batteryFull" : "batteryCharging") : "batteryMedium", size: 17, color: plugged ? GREEN : p.skin.muted }, plugged ? (full ? "Fully charged" : "Charging") : "On battery", "", room);
  if (percent === null) return;
  const x = w - 16 - room;
  const from = plugged ? Math.max(0, percent - 18) : percent;
  const k = p.entry(0, 900, (ms) => eased(ms, 900));
  meter(p, x, h / 2, 40, 7, (from + (percent - from) * k) / 100, plugged ? GREEN : p.skin.text);
  p.text(text, x + 46, h / 2, ROW, 600, p.skin.text);
}

interface Button {
  label: string;
  icon?: IconName;
  primary?: boolean;
  click: () => void;
}

const buttonWidth = (p: Pen, b: Button) => (b.icon && !b.primary ? 28 : 20 + p.width(b.label, 11.2, 700) + (b.icon ? 16 : 0));

/** Buttons side by side from `x`, centred on `mid`. */
function buttons(p: Pen, all: Button[], x: number, mid: number): void {
  for (const b of all) {
    const w = buttonWidth(p, b);
    const { over, down } = p.spot({ id: b.label, x, y: mid - 14, w, h: 28, click: b.click });
    const lit = p.follow(`lit:${b.label}`, over ? 1 : 0, { stiffness: 900, damping: 60, mass: 1 });
    const left = x;
    p.at(x + w / 2, mid, p.follow(`press:${b.label}`, down ? 0.95 : 1, { stiffness: 900, damping: 60, mass: 1 }), 1, () => {
      p.box(left, mid - 14, w, 28, 14, b.primary ? p.skin.accent : p.fg(0.1 + 0.08 * lit));
      if (b.primary && lit > 0) p.box(left, mid - 14, w, 28, 14, `rgba(255,255,255,${(0.12 * lit).toFixed(3)})`);
      // White on a white accent would vanish.
      const ink = !b.primary ? p.skin.text : p.skin.accent === "#ffffff" ? p.skin.base : "#ffffff";
      if (b.icon) p.icon(b.icon, b.primary ? left + 16 : left + 14, mid, b.primary ? 12 : 13, ink);
      if (!b.icon || b.primary) p.text(b.label, left + 10 + (b.icon ? 16 : 0), mid, 11.2, 700, ink);
    });
    x += w + 4;
  }
}

/** A picture of `size` on the left, two lines, and buttons on the right. */
function medium(p: Pen, w: number, h: number, size: number, picture: (x: number, y: number) => void, title: string, sub: string, actions: Button[] = []): void {
  const mid = h / 2;
  const pop = p.entry(50, 700, (ms) => (ms === Infinity ? 1 : sprung(ms, ...POP)));
  p.at(14 + size / 2, mid, 0.6 + 0.4 * pop, pop, () => picture(14, mid - size / 2));
  const room = actions.reduce((sum, b) => sum + buttonWidth(p, b) + 4, -4);
  const x = 26 + size;
  const most = w - 14 - (actions.length ? room + 12 : 0) - x;
  const k = p.entry(80, 220, (ms) => eased(ms, 220));
  p.at(0, 0, 1, k, () => {
    const at = x - 6 * (1 - k);
    p.text(title, at, sub ? mid - 8 : mid, 13.44, 700, p.skin.text, most);
    p.text(sub, at, mid + 9.2, 11.52, 400, p.skin.muted, most);
  });
  if (actions.length) p.at(0, 0, 1, p.entry(140, 300, (ms) => eased(ms, 300)), () => buttons(p, actions, w - 14 - room, mid));
}

/** An icon on a soft tile. */
const tile = (p: Pen, name: IconName, size: number, icon: number, r: number, color = p.skin.text, back = p.fg(0.1)) => (x: number, y: number) => {
  p.box(x, y, size, size, r, back);
  p.icon(name, x + size / 2, y + size / 2, icon, color);
};

/** Stands in for a picture that is still loading. */
function shimmer(p: Pen, x: number, y: number, w: number, h: number, r: number): void {
  let paint: string | ReturnType<Pen["ctx"]["createLinearGradient"]> = p.fg(0.1);
  if (!p.calm) {
    p.again(33);
    const at = x + w * (((p.now % 1400) / 1400) * 3 - 0.5);
    paint = p.ctx.createLinearGradient(at - w * 0.6, y, at + w * 0.6, y);
    for (const [k, a] of [[0, 0.08], [0.5, 0.16], [1, 0.08]] as const) paint.addColorStop(k, p.fg(a));
  }
  p.ctx.fillStyle = paint;
  p.ctx.beginPath();
  p.ctx.roundRect(x, y, w, h, r);
  p.ctx.fill();
}

const DEVICE: Record<BtDevice["kind"], IconName> = { headphones: "headphones", speaker: "speaker", mouse: "mouse", keyboard: "keyboard", controller: "gamepad", phone: "smartphone", watch: "watch", other: "bluetooth" };

function device(p: Pen, w: number, h: number, { device: d, connected }: Of<"device">): void {
  const icon = DEVICE[d.kind] ?? "bluetooth";
  if (!connected) return compact(p, w, h, { name: icon, color: p.skin.text }, d.name, "Disconnected");
  medium(
    p, w, h, 44,
    (x, y) => {
      p.circle(x + 22, y + 22, 18, 3, p.fg(0.14));
      const part = d.battery === null ? 0 : (d.battery / 100) * p.entry(150, 1000, (ms) => eased(ms, 1000));
      if (part > 0) {
        const c = p.ctx;
        c.strokeStyle = HEAT_COLOR[d.battery! <= 15 ? "hot" : d.battery! <= 30 ? "warn" : "ok"];
        c.lineWidth = 3;
        c.lineCap = "round";
        c.beginPath();
        c.arc(x + 22, y + 22, 18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * part);
        c.stroke();
      }
      p.icon(icon, x + 22, y + 22, 18, p.skin.text);
    },
    d.name,
    d.battery === null ? "Connected" : `Connected · ${d.battery}% battery`,
  );
}

function toast(p: Pen, w: number, h: number, { app, title, body, count }: Of<"toast">, act: Actions): void {
  medium(
    p, w, h, 40,
    (x, y) => {
      const icon = act.icon(`shell:AppsFolder\\${app}`);
      if (!icon || !p.image(icon, x, y, 40, 40, 10, false)) tile(p, "bell", 40, 18, 12)(x, y);
      if (count <= 1) return;
      const s = `${count}`;
      const [bw, ms] = [Math.max(18, p.width(s, 9.92, 800) + 8), Math.min(p.age, p.changed("count", s).ms)];
      if (ms < 400) p.again(0);
      p.at(x + 46 - bw / 2, y + 3, 0.4 + 0.6 * (ms < 400 ? sprung(ms, 500, 25) : 1), 1, () => {
        p.box(x + 46 - bw, y - 6, bw, 18, 9, "#ff4d5e");
        p.text(s, x + 46 - bw / 2 - p.width(s, 9.92, 800) / 2, y + 3, 9.92, 800, "#ffffff");
      });
    },
    title,
    count > 1 ? `${count} new · ${body}` : body,
    [
      {
        label: "Open",
        primary: true,
        click: () => {
          act.run("system_open_app", { aumid: app });
          act.dismiss();
        },
      },
      { label: "Dismiss", icon: "x", click: () => act.dismiss() },
    ],
  );
}

const keep = (act: Actions, path: string): Button => ({
  label: "Keep on the shelf",
  icon: "inbox",
  click: () => {
    act.shelf([path]);
    act.dismiss();
  },
});

function download(p: Pen, w: number, h: number, { name, path }: Of<"download">, act: Actions, note: string | null): void {
  medium(
    p, w, h, 40,
    (x, y) => {
      p.spot({ id: "file", x, y, w: 40, h: 40, files: [path] });
      const icon = act.thumbnail(path, 96);
      if (icon === undefined) shimmer(p, x, y, 40, 40, 8);
      else if (!icon || !p.image(icon, x, y, 40, 40, 8)) p.icon("download", x + 20, y + 20, 20, p.skin.accent);
      p.dot(x + 36, y + 36, 8, GREEN);
      p.icon("download", x + 36, y + 36, 9, "#ffffff", 3);
    },
    name,
    note ?? "Downloaded · drag it, or keep it on the shelf",
    [
      { label: "Open", primary: true, click: () => act.run("shelf_open", { path }, "dismiss") },
      { label: "Show in folder", icon: "folderOpen", click: () => act.run("shelf_reveal", { path }, "dismiss") },
      keep(act, path),
    ],
  );
}

function screenshot(p: Pen, w: number, h: number, { name, path }: Of<"screenshot">, act: Actions, note: string | null): void {
  const mid = (h - 4) / 2;
  const pop = p.entry(0, 900, (ms) => (ms === Infinity ? 1 : sprung(ms, 380, 22)));
  const [x, y] = [14, mid - 43];
  p.spot({ id: "file", x, y, w: 132, h: 86, files: [path], twice: () => act.run("shelf_open", { path }) });
  p.at(
    x + 66, mid, 0.7 + 0.3 * pop, pop,
    () => {
      p.ctx.shadow(x + 8, y + 16, 116, 70, 20, "rgba(0,0,0,.6)");
      const thumb = act.thumbnail(path, 256);
      p.box(x, y, 132, 86, 12, p.skin.base);
      p.box(x, y, 132, 86, 12, p.fg(0.1));
      if (!thumb || !p.image(thumb, x, y, 132, 86, 12)) shimmer(p, x, y, 132, 86, 12);
      p.frame(x - 0.5, y - 0.5, 133, 87, 12.5, 1, p.fg(0.15));
      // A camera flash as it lands.
      const flash = 0.85 * (1 - p.entry(0, 500, (ms) => eased(ms, 500)));
      if (flash > 0) p.box(x, y, 132, 86, 12, `rgba(255,255,255,${flash.toFixed(3)})`);
    },
    (-4 * (1 - pop) * Math.PI) / 180,
  );
  const [tx, top, most] = [160, mid - 36.96, w - 174];
  p.text("Screenshot saved", tx, top + 10.3, 13.76, 700, p.skin.text, most);
  p.text(note ?? name, tx, top + 29.3, 11.52, 400, p.skin.muted, most);
  buttons(
    p,
    [
      { label: "Copy", icon: "copy", primary: true, click: () => act.run("system_copy_files", { paths: [path] }, { note: "Copied. Paste it anywhere" }) },
      { label: "Open", icon: "externalLink", click: () => act.run("shelf_open", { path }, "dismiss") },
      keep(act, path),
      { label: "Dismiss", icon: "x", click: () => act.dismiss() },
    ],
    tx,
    top + 59.9,
  );
}

const tints = new Map<string, string>();

function track(p: Pen, w: number, h: number, { title, artist, artwork }: Of<"track">): void {
  medium(
    p, w, h, 44,
    (x, y) => {
      if (!artwork) return tile(p, "volume2", 44, 18, 10)(x, y);
      let glow = tints.get(artwork);
      if (!glow) {
        const rgb = host().tint(artwork);
        glow = rgb.length === 3 ? `rgb(${rgb.map(Math.round).join(",")})` : p.skin.accent;
        tints.clear();
        tints.set(artwork, glow);
      }
      const turn = p.entry(50, 900, (ms) => (ms === Infinity ? 1 : sprung(ms, 300, 16)));
      p.at(
        x + 22, y + 22, 1, 1,
        () => {
          p.ctx.shadow(x + 4, y + 10, 36, 36, 22, glow);
          if (!p.image(artwork, x, y, 44, 44, 10)) tile(p, "volume2", 44, 18, 10)(x, y);
          p.frame(x - 0.5, y - 0.5, 45, 45, 10.5, 1, "rgba(255,255,255,.08)");
        },
        (-8 * (1 - turn) * Math.PI) / 180,
      );
    },
    title,
    artist ? `Now playing · ${artist}` : "Now playing",
  );
}

/** A hairline that runs out with the popup's time, and stops while pointed at. */
function countdown(p: Pen, w: number, h: number, { until, left }: World["popup"]): void {
  const x = 24;
  const room = w - 48;
  p.box(x, h - 5, room, 2, 1, p.fg(0.1));
  const rest = until === null ? left : Math.max(0, until - p.now);
  const start = p.memory.start(`${until}`, rest);
  const part = Math.min(1, start / 7000 + 0.2) * (start > 0 ? rest / start : 0);
  if (part > 0) p.within(x, h - 5, room, 2, 1, () => p.box(x, h - 5, room * part, 2, 1, p.fg(0.45)));
  if (until !== null && rest > 0) p.again(p.calm ? 500 : 33);
}

function popupView(p: Pen, w: number, h: number, world: World, popup: Popup): void {
  const [b, { act }] = [popup.body, world];
  switch (b.kind) {
    case "hud":
      hud(p, w, h, b);
      break;
    case "privacy":
      compact(p, w, h, b.device === "camera" ? { name: "camera", color: "#30d158" } : { name: "mic", color: "#ff9f0a" }, `${b.app} is using your ${b.device === "camera" ? "camera" : "microphone"}`);
      break;
    case "wifi":
      if (b.ssid) compact(p, w, h, { name: "wifi", color: p.skin.accent }, b.ssid, "Connected to");
      else compact(p, w, h, { name: "wifiOff", color: p.skin.muted }, "Wi-Fi disconnected");
      break;
    case "focus":
      compact(p, w, h, { name: "timer", color: "#ff9a5c" }, b.phase === "work" ? "Focus done. Time for a break" : "Break's over. Back to it");
      break;
    case "power":
      if (!b.low) power(p, w, h, b);
      else
        medium(p, w, h, 40, tile(p, "batteryLow", 40, 20, 12, "#ff5a5f", mixed("#ff5a5f", 0.18)), `Battery low · ${b.power.percent ?? 0}%`, "Plug in soon, or turn on Energy saver", [
          { label: "Energy saver", click: () => act.run("dock_launch", { target: "ms-settings:batterysaver" }) },
        ]);
      break;
    case "device":
      device(p, w, h, b);
      break;
    case "toast":
      toast(p, w, h, b, act);
      break;
    case "download":
      download(p, w, h, b, act, world.popup.note);
      break;
    case "screenshot":
      screenshot(p, w, h, b, act, world.popup.note);
      break;
    case "track":
      track(p, w, h, b);
      break;
    case "digest":
      medium(p, w, h, 40, tile(p, "bell", 40, 18, 12), `${b.count} ${b.count === 1 ? "thing" : "things"} while you were busy`, b.apps.join(", "), [{ label: "Show", click: () => act.run("dock_open_notifications", {}) }]);
      break;
  }
  if (popup.size !== "compact") countdown(p, w, h, world.popup);
}

// ------------------------------------------------------------------ whole

export function activityView(p: Pen, w: number, h: number, world: World, a: Activity): void {
  switch (a.kind) {
    case "popup":
      return popupView(p, w, h, world, a.popup);
    case "needs-you":
      return needsYou(p, w, h, world, a.focus);
    case "focus":
      return focusTimer(p, w, h, a.state);
    case "done":
      return done(p, w, h, world, a.focus);
    case "working":
      return working(p, w, h, world, a.focus, a.session?.lastTool);
    case "music":
      return music(p, w, h, world, a.media);
    default:
      return idle(p, w, h, world);
  }
}

/** Frame rate, processor and graphics while a game runs. */
export function gameView(p: Pen, w: number, h: number, world: World, game: GameState): void {
  const mid = h / 2;
  const [snap, gpu] = [world.sensors, world.sensors?.gpu ?? null];
  const segment = (label: string, value: string, color = p.skin.text) => {
    const letters = [...label].map((c) => p.width(c, 8.96, 800) + 0.72);
    const lead = letters.reduce((a, b) => a + b, 4);
    return {
      width: lead + p.width(value, ROW, 700),
      draw: (x: number) => {
        let at = x;
        [...label].forEach((c, i) => {
          p.text(c, at, mid + 1.16, 8.96, 800, p.skin.muted);
          at += letters[i]!;
        });
        p.text(value, x + lead, mid, ROW, 700, color);
      },
    };
  };
  const now = new Date();
  p.again(60_000 - (now.getTime() % 60_000) + 20);
  const time = clockText(world.clock, now);
  const cpu = !snap ? "—" : snap.cpuTemp != null ? `${Math.round(snap.cpuTemp)}° ${snap.cpu}%` : `${snap.cpu}%`;
  const parts = [
    game.fps !== null
      ? segment("FPS", `${Math.round(game.fps)}`, fpsColor(game.fps))
      : { width: 15, draw: (x: number) => p.icon("gamepad", x + 7.5, mid, 15, p.skin.accent) },
    segment("CPU", cpu, snap?.cpuTemp != null ? HEAT_COLOR[heat(snap.cpuTemp, 80, 92)] : undefined),
    segment("GPU", gpu ? `${gpu.temp != null ? `${gpu.temp}° ` : ""}${gpu.usage ?? 0}%` : "—", gpu?.temp != null ? HEAT_COLOR[heat(gpu.temp, 78, 87)] : undefined),
    { width: p.width(time, ROW, 700), draw: (x: number) => void p.text(time, x, mid, ROW, 700, p.skin.muted) },
  ];
  const gap = Math.max(12, (w - 32 - parts.reduce((s, q) => s + q.width, 0)) / 3);
  let x = 16;
  for (const q of parts) {
    q.draw(x);
    x += q.width + gap;
  }
}

/** The open island until its page takes over: the row of pages, and after a moment a placeholder. */
export function panelView(p: Pen, w: number, h: number, page: Page, asking: boolean): void {
  p.at(0, 0, 1, p.entry(60, 200, (ms) => eased(ms, 200)), () => {
    if (asking) return;
    const y = h - SHELF_H + 11;
    let x = (w - (PAGES.length * 36 - 4)) / 2;
    for (const one of PAGES) {
      if (one === page) p.box(x, y - 11, 32, 22, 11, p.fg(0.12));
      p.icon(PAGE_ICON[one], x + 16, y, 13, one === page ? p.skin.text : p.skin.muted, 2.2);
      x += 36;
    }
  });
  const late = p.age - 450;
  if (late < 0) return p.again(-late);
  const bottom = h - (asking ? 16 : SHELF_H + 6);
  p.at(0, 0, 1, eased(late, 250), () => {
    shimmer(p, 24, 18, w * 0.4, 16, 8);
    shimmer(p, 24, 46, w - 48, bottom - 46, 14);
  });
}
