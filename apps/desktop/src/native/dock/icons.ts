import { ask } from "../ask";
import { host } from "../canvas";

/** App icons by key, loaded once. The least recently drawn make room for new ones. */

const KEEP = 64;
/** Sharp at the largest magnification on a screen scaled to 200 %. */
const SIZE = 108;

interface Icon {
  /** Number, width, height; empty: there is none. */
  picture: number[];
  src: string | null;
}

export class Icons {
  private readonly got = new Map<string, Icon | undefined>();
  private round = 0;

  constructor(private readonly changed: () => void) {}

  /** undefined: still loading; empty: this app has none. */
  get(key: string): number[] | undefined {
    if (this.got.has(key)) {
      const icon = this.got.get(key);
      // Most recently used last.
      this.got.delete(key);
      this.got.set(key, icon);
      return icon?.picture;
    }
    this.got.set(key, undefined);
    this.tidy();
    const round = this.round;
    ask<string | null>("dock_icon", { key })
      .catch(() => null)
      .then((src) => {
        if (round !== this.round || !this.got.has(key)) return;
        this.got.set(key, { src, picture: src ? host().image(src, SIZE) : [] });
        this.changed();
      });
    return undefined;
  }

  private tidy(): void {
    for (const [key, icon] of this.got) {
      if (this.got.size <= KEEP) return;
      this.got.delete(key);
      if (icon?.src) host().release(icon.src);
    }
  }

  clear(): void {
    this.round++;
    for (const icon of this.got.values()) if (icon?.src) host().release(icon.src);
    this.got.clear();
  }
}
