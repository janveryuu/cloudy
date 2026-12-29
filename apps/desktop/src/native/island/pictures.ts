import { host } from "../canvas";
import { ask } from "../ask";

/** App icons and file thumbnails, fetched when first drawn. Only the last few are kept. */
const KEEP = 6;

export class Pictures {
  private readonly got = new Map<string, string | null | undefined>();

  constructor(private readonly changed: () => void) {}

  icon(key: string): string | null | undefined {
    return this.get(`icon:${key}`, () => ask<string | null>("dock_icon", { key }));
  }

  thumbnail(path: string, size: number): string | null | undefined {
    const load = () => ask<string | null>("shelf_thumbnail", { path, size });
    // The file may still be on its way to the disk: one more try a little later.
    return this.get(`${size}:${path}`, () => load().then((v) => v ?? new Promise((r) => setTimeout(r, 1200)).then(load)));
  }

  private get(key: string, load: () => Promise<string | null>): string | null | undefined {
    if (this.got.has(key)) return this.got.get(key);
    this.got.set(key, undefined);
    for (const [old, src] of this.got) {
      if (this.got.size <= KEEP) break;
      this.got.delete(old);
      if (src) host().release(src);
    }
    load()
      .catch(() => null)
      .then((v) => {
        if (!this.got.has(key)) return;
        this.got.set(key, v);
        this.changed();
      });
    return undefined;
  }
}
