import type { Hud, Power, Privacy } from "../../island/live";
import { powerNews, privacyNews } from "../../island/news";
import { EMPTY_QUEUE, advance, makePopup, pause, push, releaseHeld, type BtDevice, type Popup, type PopupBody, type QueueState } from "../../island/popups";
import { host } from "../canvas";
import { ask } from "../ask";
import { on } from "../core";

/** What the PC is doing that the island shows. The page's twin is island/live.ts. */
export class News {
  privacy: Privacy | null = null;
  private power: Power | null = null;
  private queue: QueueState = EMPTY_QUEUE;
  private timer: ReturnType<typeof setTimeout> | 0 = 0;
  private wasQuiet = false;

  constructor(
    private readonly quiet: () => boolean,
    private readonly changed: () => void,
  ) {
    ask<[Privacy | null, Power | null]>("island_sense_now")
      .then(([p, w]) => {
        [this.privacy, this.power] = [p, w];
        changed();
      })
      .catch(() => undefined);
    on<Privacy | null>("island://privacy", (p) => {
      const news = privacyNews(this.privacy, p);
      this.privacy = p;
      this.show(news);
    });
    on<Power | null>("island://power", (w) => {
      const news = powerNews(this.power, w);
      this.power = w;
      this.show(news);
    });
    on<Hud>("island://hud", (hud) => this.show({ kind: "hud", hud }));
    on<{ name: string; path: string }>("island://download", (d) => this.show({ kind: "download", ...d }));
    on<{ app: string; title: string; body: string }>("island://toast", (t) => this.show({ kind: "toast", ...t, count: 1 }));
    on<{ device: BtDevice; connected: boolean }>("island://device", (d) => this.show({ kind: "device", ...d }));
    on<{ ssid: string | null; signal: number }>("island://wifi", (w) => this.show({ kind: "wifi", ...w }));
    on<{ name: string; path: string }>("island://screenshot", (s) => this.show({ kind: "screenshot", ...s }));
  }

  get popup(): Popup | null {
    return this.queue.current;
  }
  get until(): number | null {
    return this.queue.until;
  }
  get left(): number {
    return this.queue.left;
  }

  show(body: PopupBody | null): void {
    if (body) this.set(push(this.queue, makePopup(body), host().now(), this.quiet()));
    else this.changed();
  }
  dismiss(): void {
    this.set(advance(this.queue, host().now()));
  }
  pause(on: boolean): void {
    const next = pause(this.queue, on, host().now());
    if (next !== this.queue) this.set(next);
  }
  /** Quiet time may have ended: one digest of what was held. */
  settle(): void {
    const quiet = this.quiet();
    if (this.wasQuiet && !quiet) this.set(releaseHeld(this.queue, host().now()));
    this.wasQuiet = quiet;
  }

  private set(q: QueueState): void {
    this.queue = q;
    clearTimeout(this.timer);
    this.timer = q.current && q.until !== null ? setTimeout(() => this.dismiss(), Math.max(0, q.until - host().now())) : 0;
    this.changed();
  }
}
