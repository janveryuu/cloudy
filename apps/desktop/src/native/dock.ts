import { on, type Point } from "./core";
import { DockData } from "./dock/data";
import { DockScene, type Pointer } from "./dock/scene";

/**
 * The docks without a browser, one per monitor. The core opens and places their
 * windows (src-tauri/src/dock/mod.rs); menus and the launcher stay pages.
 */
export class DockStage {
  private readonly docks = new Map<number, DockScene>();
  private readonly data = new DockData((what) => this.each((d) => d.touch(what)));

  constructor() {
    on<{ n: number; scale: number; visible: boolean; w: number; h: number }>("dock://window", (state) => {
      let dock = this.docks.get(state.n);
      if (!dock) {
        this.data.start();
        this.docks.set(state.n, (dock = new DockScene(state.n, this.data)));
        this.hear(state.n);
      }
      dock.window(state);
    });
    on<number>("dock://gone", (n) => {
      this.docks.get(n)?.close();
      this.docks.delete(n);
      if (!this.docks.size) this.data.stop();
    });
    on<boolean>("dock://menu", (open) => this.each((d) => d.setMenu(open)));
    on<boolean>("dock://launcher", (open) => this.each((d) => d.setLauncher(open)));
    on("dock://peek", () => this.each((d) => d.peekOut()));
    on("dock://wallpaper", () => this.each((d) => d.wallpaper()));
  }

  private each(run: (d: DockScene) => void): void {
    this.docks.forEach(run);
  }

  private readonly heard = new Set<number>();
  /** Events about one window; a dock that closes and comes back is found again by its number. */
  private hear(n: number): void {
    if (this.heard.has(n)) return;
    this.heard.add(n);
    const own = <T>(event: string, run: (d: DockScene, v: T) => void) =>
      on<T>(`dock-${n}:${event}`, (v) => {
        const d = this.docks.get(n);
        if (d) run(d, v);
      });
    own<Point & { inside: boolean }>("overlay://cursor", (d, c) => d.feed(c));
    own<Pointer>("pointer://hover", (d, p) => d.hover(p));
    own<Pointer>("pointer://down", (d, p) => d.down(p));
    own<Pointer>("pointer://move", (d, p) => d.move(p));
    own<Pointer>("pointer://up", (d, p) => d.up(p));
    own("pointer://cancel", (d) => d.cancel());
    own<Pointer>("pointer://menu", (d, p) => d.rightClick(p));
    own<Pointer>("pointer://middle", (d, p) => d.middle(p));
    own<number>("pointer://wheel", (d, up) => d.wheel(up));
    own<Parameters<DockScene["seen"]>[0]>("glass://look", (d, g) => d.seen(g));
  }

  /** Draws whatever is due. Milliseconds until the next frame, or -1 to sleep. */
  frame(now: number): number {
    // Only the full bar shows the network.
    if (this.docks.size) this.data.network(this.data.settings["dock.layout"] !== "mac" && !["left", "right"].includes(this.data.settings["dock.position"] ?? ""));
    const waits = [...this.docks.values()].map((d) => d.frame(now)).filter((w) => w >= 0);
    return waits.length ? Math.min(...waits) : -1;
  }
}
