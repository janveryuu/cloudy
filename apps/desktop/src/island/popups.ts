/**
 * Smart popups: what the island says on its own, queued by urgency.
 *
 * - Urgent beats normal beats ambient; an urgent one takes over at once.
 * - The same kind of moment coalesces: five volume steps are one HUD, three
 *   Discord toasts read "3 from Discord", a new screenshot replaces the last.
 * - Pointing at a popup pauses its timer; it resumes with at least 1.5 s.
 * - Do not disturb, quiet hours and game mode let only urgent ones through
 *   (the rest are counted for a digest).
 */
import type { Hud, Power } from "./live";

export type PopupSize = "compact" | "medium" | "large";
/** 0 ambient · 1 normal · 2 urgent */
export type Priority = 0 | 1 | 2;

export interface BtDevice {
  id: string;
  name: string;
  kind: "headphones" | "speaker" | "mouse" | "keyboard" | "controller" | "phone" | "watch" | "other";
  battery: number | null;
}

export type PopupBody =
  | { kind: "hud"; hud: Hud }
  | { kind: "toast"; app: string; title: string; body: string; count: number }
  | { kind: "download"; name: string; path: string }
  | { kind: "power"; power: Power; low: boolean }
  | { kind: "privacy"; device: "mic" | "camera"; app: string }
  | { kind: "device"; device: BtDevice; connected: boolean }
  | { kind: "wifi"; ssid: string | null; signal: number }
  | { kind: "screenshot"; name: string; path: string }
  | { kind: "track"; title: string; artist: string; artwork: string | null }
  | { kind: "focus"; phase: "work" | "break" }
  | { kind: "digest"; count: number; apps: string[] };

export interface Popup {
  id: number;
  body: PopupBody;
  /** Same key = same moment: the newer one replaces (and may merge into) the older. */
  key: string;
  priority: Priority;
  size: PopupSize;
  /** How long it stays, ms (paused while pointed at). */
  hold: number;
}

/** Island shape for each popup size. */
export const POPUP_SIZE: Record<PopupSize, { w: number; h: number }> = {
  compact: { w: 284, h: 36 },
  medium: { w: 388, h: 66 },
  large: { w: 432, h: 118 },
};

let nextId = 1;

/** Fill in key, priority, size and hold for a moment. */
export function makePopup(body: PopupBody): Popup {
  const p = (key: string, priority: Priority, size: PopupSize, hold: number): Popup => ({ id: nextId++, body, key, priority, size, hold });
  switch (body.kind) {
    case "hud":
      return p(`hud:${body.hud.kind}`, 2, "compact", 1600);
    case "toast":
      return p(`toast:${body.app}`, 1, "medium", 5200);
    case "download":
      return p(`download:${body.path}`, 1, "medium", 6000);
    case "power":
      return body.low ? p("power", 2, "medium", 6000) : p("power", 0, "compact", 3200);
    case "privacy":
      return p(`privacy:${body.device}`, 2, "compact", 3500);
    case "device":
      return p(`device:${body.device.id}`, 1, body.connected ? "medium" : "compact", body.connected ? 4200 : 2600);
    case "wifi":
      return p("wifi", 0, "compact", 2800);
    case "screenshot":
      return p("screenshot", 1, "large", 7000);
    case "track":
      return p("track", 0, "medium", 3200);
    case "focus":
      return p("focus", 1, "compact", 4000);
    case "digest":
      return p("digest", 1, "medium", 5000);
  }
}

export interface QueueState {
  current: Popup | null;
  /** performance.now() when the current one ends; null while paused. */
  until: number | null;
  /** ms left when paused. */
  left: number;
  queue: Popup[];
  /** Normal/ambient popups swallowed while quiet, for the digest. */
  held: { count: number; apps: string[] };
}

export const EMPTY_QUEUE: QueueState = { current: null, until: null, left: 0, queue: [], held: { count: 0, apps: [] } };

/** Merge a newer popup into an older one with the same key. */
function merge(old: Popup, fresh: Popup): Popup {
  if (old.body.kind === "toast" && fresh.body.kind === "toast") {
    return { ...fresh, id: old.id, body: { ...fresh.body, count: old.body.count + 1 } };
  }
  return { ...fresh, id: old.id };
}

function insert(queue: Popup[], p: Popup): Popup[] {
  const i = queue.findIndex((q) => q.key === p.key);
  if (i >= 0) return queue.map((q, j) => (j === i ? merge(q, p) : q));
  const at = queue.findIndex((q) => q.priority < p.priority);
  return at < 0 ? [...queue, p] : [...queue.slice(0, at), p, ...queue.slice(at)];
}

/** A new moment arrives. `quiet`: only urgent ones show now. */
export function push(s: QueueState, p: Popup, now: number, quiet: boolean): QueueState {
  if (quiet && p.priority < 2) {
    if (p.body.kind === "hud" || p.body.kind === "wifi" || p.body.kind === "track") return s;
    const app = p.body.kind === "toast" ? p.body.app : p.body.kind;
    return { ...s, held: { count: s.held.count + 1, apps: s.held.apps.includes(app) ? s.held.apps : [...s.held.apps, app].slice(-6) } };
  }
  const cur = s.current;
  if (!cur) return { ...s, current: p, until: now + p.hold, left: p.hold };
  if (cur.key === p.key) {
    const merged = merge(cur, p);
    return { ...s, current: merged, until: s.until === null ? null : now + p.hold, left: p.hold };
  }
  if (p.priority > cur.priority) {
    // An urgent moment takes over; a normal one it interrupted comes back after (ambient ones are dropped).
    const queue = cur.priority > 0 ? insert(s.queue, cur) : s.queue;
    return { ...s, current: p, until: now + p.hold, left: p.hold, queue };
  }
  return { ...s, queue: insert(s.queue, p) };
}

/** Time's up (or dismissed): show the next. */
export function advance(s: QueueState, now: number): QueueState {
  const [next, ...rest] = s.queue;
  if (!next) return { ...s, current: null, until: null, left: 0 };
  return { ...s, current: next, until: now + next.hold, left: next.hold, queue: rest };
}

/** Pointing at the popup freezes its timer; leaving resumes it. */
export function pause(s: QueueState, paused: boolean, now: number): QueueState {
  if (!s.current) return s;
  if (paused && s.until !== null) return { ...s, until: null, left: Math.max(0, s.until - now) };
  if (!paused && s.until === null) return { ...s, until: now + Math.max(1500, s.left) };
  return s;
}

/** Quiet time is over: one digest of what was held. */
export function releaseHeld(s: QueueState, now: number): QueueState {
  if (!s.held.count) return s;
  const cleared = { ...s, held: { count: 0, apps: [] } };
  return push(cleared, makePopup({ kind: "digest", count: s.held.count, apps: s.held.apps }), now, false);
}

/** Inside the user's quiet hours (local time, wraps past midnight). */
export function inQuietHours(enabled: boolean, from: number, to: number, hour: number): boolean {
  if (!enabled || from === to) return false;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}
