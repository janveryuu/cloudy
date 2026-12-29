import type { Activity } from "./activity";
import { POPUP_SIZE } from "./popups";

/** Shapes and timing of the island. Shared by the page and the native island. */

export const WINDOW_W = 680;
export const SIZE = {
  bump: { w: 72, h: 7 },
  /** Resting: status ring, time, weather. */
  idle: { w: 196, h: 34 },
  live: { w: 250, h: 34 },
  /** Now playing: album art and the title. */
  music: { w: 300, h: 36 },
  /** Game mode HUD. */
  hud: { w: 380, h: 34 },
  /** Now playing with a lyric line beside the art. */
  lyric: { w: 430, h: 36 },
};
/** Pages wider than the rest. */
const PAGE_W: Partial<Record<string, number>> = { media: 620 };
const OPEN_W = 500;
export const SHELF_H = 30;
/** Each page gets the height it needs; the panel reshapes between them. */
const PAGE_H: Record<string, number> = { clock: 150, controls: 282, weather: 286, game: 236, calendar: 196, media: 160, focus: 160, agents: 170, notes: 196, clipboard: 186, shelf: 204, mixer: 190, settings: 236, ask: 170 };
export const FLOAT_TOP = 10;
export const OPEN_DELAY = 90;
export const CLOSE_DELAY = 380;
export const DRAG_THRESHOLD = 6;
export const SPRING = { stiffness: 420, damping: 34, mass: 0.9 };
/** Tight follow while the notch is being stretched by hand. */
export const STRETCH = { stiffness: 900, damping: 42, mass: 1 };

export const PAGES = ["clock", "media", "weather", "controls", "calendar", "focus", "agents", "game", "notes", "clipboard", "shelf", "mixer", "settings"] as const;
export type Page = (typeof PAGES)[number];
export const PAGE_LABEL: Record<Page, string> = { clock: "Clock", controls: "Quick controls", weather: "Weather", game: "Game mode", calendar: "Calendar", media: "Now playing", focus: "Focus timer", agents: "Agents", notes: "Notes", clipboard: "Clipboard", shelf: "Shelf", mixer: "Volume mixer", settings: "Island settings" };

export interface Size {
  w: number;
  h: number;
}

/** The open island on a page. `playing`: there is a song to show. `asking`: a permission prompt instead. */
export function openSize(page: Page, playing: boolean, asking: boolean): Size {
  if (asking) return { w: OPEN_W, h: PAGE_H.ask! };
  const media = page === "media";
  return { w: media && playing ? PAGE_W.media! : OPEN_W, h: (media ? (playing ? 300 : 150) : PAGE_H[page]!) + SHELF_H };
}

/** The resting island. `lyrics`: this song has lines that move along with it. */
export function restSize(activity: Activity, hud: boolean, lyrics: boolean): Size {
  if (hud) return SIZE.hud;
  if (activity.kind === "popup") return POPUP_SIZE[activity.popup.size];
  if (activity.kind === "music") return lyrics ? SIZE.lyric : SIZE.music;
  return activity.kind === "none" ? SIZE.idle : SIZE.live;
}
