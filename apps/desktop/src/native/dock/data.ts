import type { DockApp, DockStats } from "../../dock/useDock";
import type { AgentSnapshot } from "../../lib/agents";
import type { MediaState } from "../../lib/media";
import type { Settings } from "../../lib/settings";
import type { Forecast } from "../../lib/weather";
import { ask } from "../ask";
import { host } from "../canvas";
import { call, on } from "../core";
import { Icons } from "./icons";

/** What every dock shows: apps, music, weather, load. Asked for only while there is a dock. */

export interface Wifi {
  on: boolean;
  signal: number | null;
  wired: boolean;
}

export interface Machine {
  battery: boolean;
  cores: number;
  memory: number;
  reducedMotion: boolean;
  clock: string;
  locale: string;
  usZone: boolean;
}

/** The playing song's cover: the picture, only its colours, and its main one. */
export interface Art {
  src: string;
  picture: number[];
  soft: number[];
  tint: [number, number, number] | null;
}

const QUIET: MediaState = { available: false, title: "", artist: "", album: "", app: "", playing: false, shuffle: null, repeat: null, positionMs: 0, durationMs: 0, sampledAt: 0, artwork: null };
/** Sharp enough for the 24-unit cover on any screen. */
const COVER = 96;

export class DockData {
  settings: Partial<Settings> = {};
  machine: Machine = { battery: false, cores: 8, memory: 8, reducedMotion: false, clock: "h:mm tt", locale: "en-US", usZone: true };
  snapshot: AgentSnapshot = { sessions: [], focus: [], usage: [] };
  apps: DockApp[] | null = null;
  stats: DockStats | null = null;
  media: MediaState = QUIET;
  art: Art | null = null;
  /** undefined: still loading. */
  forecast: Forecast | null | undefined = undefined;
  wifi: Wifi | null = null;
  date = "";
  readonly icons: Icons;
  private running = false;
  private wantsWifi = false;
  private timers: ReturnType<typeof setTimeout>[] = [];

  /** `changed`: draw again; `what` says which kind of thing. */
  constructor(private readonly changed: (what: "all" | "apps" | "widgets") => void) {
    this.icons = new Icons(() => changed("apps"));
    const hear = <T>(event: string, what: "all" | "apps" | "widgets", use: (v: T) => void) =>
      on<T>(event, (v) => {
        use(v);
        if (this.running) changed(what);
      });
    hear<{ key: keyof Settings; value: string }>("settings://changed", "all", ({ key, value }) => (this.settings = { ...this.settings, [key]: value }));
    hear<Partial<Machine>>("machine://changed", "all", (m) => {
      this.machine = { ...this.machine, ...m };
      if (this.running) this.today();
    });
    hear<AgentSnapshot>("agent://snapshot", "all", (s) => (this.snapshot = s));
    hear<DockApp[]>("dock://apps", "apps", (a) => (this.apps = a));
    hear<DockStats>("dock://stats", "widgets", (s) => (this.stats = s));
    hear<MediaState>("media://state", "all", (m) => this.play(m));
    on("weather://updated", () => this.running && this.weather());
  }

  /** The first dock opened. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.settings = call<Partial<Settings>>("settings_get") ?? {};
    this.machine = { ...this.machine, ...call<Partial<Machine>>("machine") };
    this.snapshot = call<AgentSnapshot>("agents_snapshot") ?? this.snapshot;
    this.apps = call<DockApp[]>("dock_apps");
    this.stats = call<DockStats>("dock_stats");
    this.today();
    this.fetch<MediaState>("media_state", (m) => this.play(m));
    this.weather();
    this.timers.push(setInterval(() => this.weather(), 5 * 60_000), setInterval(() => this.net(), 10_000));
    this.minute();
  }

  /** The last dock closed: nothing left to keep up to date. */
  stop(): void {
    this.running = false;
    this.timers.forEach((t) => clearTimeout(t));
    this.timers = [];
    this.icons.clear();
    this.cover(null);
    this.wantsWifi = false;
    this.wifi = null;
  }

  /** The user dragged a pinned app: shown so at once, on every dock. The core's own list follows. */
  reorder(order: readonly string[]): void {
    const place = new Map(order.map((id, i) => [id, i]));
    const at = (a: DockApp) => (a.pinned ? (place.get(a.id) ?? order.length) : Infinity);
    this.apps = this.apps && [...this.apps].sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
    ask("dock_pins_reorder", { order }).catch(() => {
      this.apps = call<DockApp[]>("dock_apps");
      this.changed("apps");
    });
    this.changed("apps");
  }

  /** Only the full bar shows the network. */
  network(on: boolean): void {
    if (on === this.wantsWifi) return;
    this.wantsWifi = on;
    if (on) this.net();
    else this.wifi = null;
  }

  private fetch<T>(name: string, use: (v: T) => void, failed?: () => void): void {
    ask<T>(name)
      .then(use, () => failed?.())
      .then(() => this.running && this.changed("all"));
  }

  private weather(): void {
    this.fetch<{ forecast: Forecast | null; status: string }>(
      "weather_get",
      (w) => (this.forecast = w.forecast ?? (w.status === "loading" ? undefined : null)),
      () => (this.forecast ??= null),
    );
  }

  private net(): void {
    if (!this.running || !this.wantsWifi) return;
    ask<{ available: boolean; on: boolean; connected: { signal: number } | null; wired: boolean }>("net_wifi")
      .then((w) => {
        const now = w.available || w.wired ? { on: w.on, signal: w.connected?.signal ?? null, wired: w.wired } : null;
        if (JSON.stringify(now) === JSON.stringify(this.wifi) || !this.wantsWifi) return;
        this.wifi = now;
        this.changed("widgets");
      })
      .catch(() => undefined);
  }

  private today(): void {
    this.date = call<{ short: string }>("today")?.short ?? "";
  }

  /** The clock moves on at each full minute. */
  private minute(): void {
    const d = new Date();
    this.timers[2] = setTimeout(() => {
      this.today();
      this.changed("widgets");
      this.minute();
    }, 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 30);
  }

  private play(m: MediaState): void {
    this.media = m;
    if (this.running) this.cover(m.artwork);
  }

  private cover(src: string | null): void {
    const old = this.art;
    if ((old?.src ?? null) === src) return;
    this.art = null;
    if (src) {
      const [r, g, b] = host().tint(src);
      this.art = { src, picture: host().image(src, COVER), soft: host().soft(src), tint: r === undefined ? null : [r, g!, b!] };
    }
    // The island may still show the old cover for a moment; it lets go of it later too.
    if (old) setTimeout(() => old.src !== this.media.artwork && host().release(old.src), 2500);
  }
}
