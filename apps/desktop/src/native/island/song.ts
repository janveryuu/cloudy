import { LEAD_MS, lineAt, type Lyrics } from "../../lib/lyrics";
import { livePosition, type MediaState } from "../../lib/media";
import { ask } from "../ask";

const NONE: Lyrics = { synced: [], plain: null, instrumental: false };

/** The words of the song that plays, once the user turned them on. The page's twin is lib/lyrics.ts. */
export class Song {
  private id = "";
  private words = NONE;
  private readonly known = new Map<string, Lyrics>();
  private timer: ReturnType<typeof setTimeout> | 0 = 0;

  constructor(private readonly changed: () => void) {}

  follow(m: MediaState, enabled: boolean): void {
    const id = enabled && m.available && m.title ? `${m.title}\u0001${m.artist}\u0001${Math.round(m.durationMs / 2000)}` : "";
    if (id === this.id) return;
    this.id = id;
    clearTimeout(this.timer);
    this.words = this.known.get(id) ?? NONE;
    if (!id || this.known.has(id)) return;
    // Wait a moment: skipping through songs shouldn't look each one up.
    this.timer = setTimeout(() => {
      ask<{ lyrics: Lyrics | null; status: string }>("lyrics_get", { title: m.title, artist: m.artist, album: m.album, durationMs: Math.round(m.durationMs) })
        .then(({ lyrics, status }) => {
          if (status !== "offline") this.known.set(id, lyrics ?? NONE);
          // Old songs make room for new ones.
          if (this.known.size > 20) this.known.delete(this.known.keys().next().value!);
          if (id !== this.id) return;
          this.words = lyrics ?? NONE;
          this.changed();
        })
        .catch(() => undefined);
    }, 450);
  }

  /** This song has lines that move along with it. */
  get synced(): boolean {
    return this.words.synced.length > 0;
  }

  /** The line being sung ("" before the first), and the milliseconds until the next. */
  line(m: MediaState): { text: string; next: number } {
    const lines = this.words.synced;
    const pos = livePosition(m);
    const i = lineAt(lines, pos);
    const after = lines[i + 1];
    return { text: lines[i]?.text ?? "", next: m.playing && after ? Math.max(20, after.at - LEAD_MS - pos) : Infinity };
  }
}
