import type { Power, Privacy } from "./live";
import type { PopupBody } from "./popups";

/** Which popup a change deserves, if any. Shared by the page and the native island. */

/** An app just started using the camera or the microphone. */
export function privacyNews(was: Privacy | null, now: Privacy | null): PopupBody | null {
  const cam = now?.camera.find((a) => !was?.camera.includes(a));
  if (cam) return { kind: "privacy", device: "camera", app: cam };
  const mic = now?.mic.find((a) => !was?.mic.includes(a));
  return mic ? { kind: "privacy", device: "mic", app: mic } : null;
}

/** Battery levels worth a warning while unplugged. */
const LOW = [20, 10, 5];

/** Plugged in or out, full, or running low. */
export function powerNews(was: Power | null, now: Power | null): PopupBody | null {
  if (!now?.hasBattery || !was) return null;
  const [level, before] = [now.percent, was.percent];
  if (now.plugged !== was.plugged || (now.plugged && level === 100 && before !== 100)) return { kind: "power", power: now, low: false };
  const low = !now.plugged && level !== null && before !== null && LOW.some((l) => level <= l && before > l);
  return low ? { kind: "power", power: now, low: true } : null;
}
