import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./agents";
import { livePosition, type MediaState } from "./media";

export interface LyricLine {
  /** ms from the start of the song */
  at: number;
  text: string;
}

export interface Lyrics {
  synced: LyricLine[];
  plain: string | null;
  instrumental: boolean;
}

export type LyricsStatus = "off" | "loading" | "found" | "none" | "offline" | "idle";

/** Show a line this much before its stamp, so it lands as it's sung. */
export const LEAD_MS = 180;

/** Index of the line being sung at `pos` (-1 before the first). */
export function lineAt(lines: LyricLine[], pos: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]!.at <= pos + LEAD_MS) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

const memo = new Map<string, { lyrics: Lyrics | null; status: LyricsStatus }>();

/**
 * Lyrics for what's playing (any app: music, videos), when the user turned
 * them on. `enabled`: the island.lyrics setting is "1".
 */
export function useLyrics(media: MediaState, enabled: boolean): { lyrics: Lyrics | null; status: LyricsStatus } {
  const id = media.available && media.title ? `${media.title}\u0001${media.artist}\u0001${Math.round(media.durationMs / 2000)}` : "";
  const [answer, setAnswer] = useState<{ id: string; lyrics: Lyrics | null; status: LyricsStatus } | null>(null);
  const req = useRef(0);
  const hit = id ? memo.get(id) : undefined;

  useEffect(() => {
    if (!id || !enabled || !isTauri() || memo.has(id)) return;
    const n = ++req.current;
    // Wait a moment: skipping through songs shouldn't look each one up.
    const t = window.setTimeout(() => {
      void invoke<{ lyrics: Lyrics | null; status: LyricsStatus }>("lyrics_get", { title: media.title, artist: media.artist, album: media.album, durationMs: Math.round(media.durationMs) })
        .then((r) => {
          if (r.status !== "offline") memo.set(id, r);
          if (n === req.current) setAnswer({ id, ...r });
        })
        .catch(() => n === req.current && setAnswer({ id, lyrics: null, status: "offline" }));
    }, 450);
    return () => window.clearTimeout(t);
    // The id already folds in title, artist and length.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, enabled]);

  if (!enabled) return { lyrics: null, status: "off" };
  if (!id) return { lyrics: null, status: "idle" };
  if (hit) return hit;
  return answer?.id === id ? { lyrics: answer.lyrics, status: answer.status } : { lyrics: null, status: "loading" };
}

/** The current line index, ticking while the song plays (re-renders only when the line changes). */
export function useLyricIndex(lines: LyricLine[] | null | undefined, media: MediaState): number {
  const [index, setIndex] = useState(-1);
  useEffect(() => {
    if (!lines?.length) return;
    const tick = () => setIndex(lineAt(lines, livePosition(media)));
    const first = requestAnimationFrame(tick);
    const id = media.playing ? window.setInterval(tick, 120) : 0;
    return () => {
      cancelAnimationFrame(first);
      window.clearInterval(id);
    };
  }, [lines, media]);
  return lines?.length ? index : -1;
}
