import { __iconData as batteryCharging } from "lucide-react/icons/battery-charging";
import { __iconData as batteryFull } from "lucide-react/icons/battery-full";
import { __iconData as batteryLow } from "lucide-react/icons/battery-low";
import { __iconData as batteryMedium } from "lucide-react/icons/battery-medium";
import { __iconData as bell } from "lucide-react/icons/bell";
import { __iconData as bluetooth } from "lucide-react/icons/bluetooth";
import { __iconData as bot } from "lucide-react/icons/bot";
import { __iconData as calendar } from "lucide-react/icons/calendar-days";
import { __iconData as camera } from "lucide-react/icons/camera";
import { __iconData as check } from "lucide-react/icons/check";
import { __iconData as clipboard } from "lucide-react/icons/clipboard";
import { __iconData as clock } from "lucide-react/icons/clock";
import { __iconData as cloudSun } from "lucide-react/icons/cloud-sun";
import { __iconData as copy } from "lucide-react/icons/copy";
import { __iconData as download } from "lucide-react/icons/download";
import { __iconData as externalLink } from "lucide-react/icons/external-link";
import { __iconData as folderOpen } from "lucide-react/icons/folder-open";
import { __iconData as gamepad } from "lucide-react/icons/gamepad-2";
import { __iconData as headphones } from "lucide-react/icons/headphones";
import { __iconData as inbox } from "lucide-react/icons/inbox";
import { __iconData as keyboard } from "lucide-react/icons/keyboard";
import { __iconData as mic } from "lucide-react/icons/mic";
import { __iconData as mouse } from "lucide-react/icons/mouse";
import { __iconData as music } from "lucide-react/icons/eighth-notes";
import { __iconData as music2 } from "lucide-react/icons/eighth-note";
import { __iconData as settings } from "lucide-react/icons/settings-2";
import { __iconData as smartphone } from "lucide-react/icons/smartphone";
import { __iconData as speaker } from "lucide-react/icons/speaker";
import { __iconData as sliders } from "lucide-react/icons/sliders-horizontal";
import { __iconData as stickyNote } from "lucide-react/icons/sticky-note";
import { __iconData as sun } from "lucide-react/icons/sun";
import { __iconData as timer } from "lucide-react/icons/timer";
import { __iconData as toggleRight } from "lucide-react/icons/toggle-right";
import { __iconData as volume1 } from "lucide-react/icons/volume-1";
import { __iconData as volume2 } from "lucide-react/icons/volume-2";
import { __iconData as volumeX } from "lucide-react/icons/volume-x";
import { __iconData as watch } from "lucide-react/icons/watch";
import { __iconData as wifi } from "lucide-react/icons/wifi";
import { __iconData as wifiOff } from "lucide-react/icons/wifi-off";
import { __iconData as x } from "lucide-react/icons/x";
import { __iconData as cable } from "lucide-react/icons/cable";
import { __iconData as chevronUp } from "lucide-react/icons/chevron-up";
import { __iconData as cpu } from "lucide-react/icons/cpu";
import { __iconData as gpu } from "lucide-react/icons/gpu";
import { __iconData as memory } from "lucide-react/icons/memory-stick";
import { __iconData as pause } from "lucide-react/icons/pause";
import { __iconData as play } from "lucide-react/icons/play";
import { __iconData as search } from "lucide-react/icons/search";
import { __iconData as skipBack } from "lucide-react/icons/skip-back";
import { __iconData as skipForward } from "lucide-react/icons/skip-forward";
import { __iconData as volume } from "lucide-react/icons/volume";
import type { Page } from "../island/sizes";
import { NativePath } from "./canvas";

/** The interface's icons as single outlines, 24 units wide. */

const ICONS = {
  batteryCharging, batteryFull, batteryLow, batteryMedium, bell, bluetooth, bot, calendar, camera, check, clipboard, clock, cloudSun, copy, download, externalLink,
  folderOpen, gamepad, headphones, inbox, keyboard, mic, mouse, music, music2, settings, smartphone, speaker, sliders, stickyNote, sun, timer, toggleRight, volume1,
  volume2, volumeX, watch, wifi, wifiOff, x,
  cable, chevronUp, cpu, gpu, memory, pause, play, search, skipBack, skipForward, volume,
};
export type IconName = keyof typeof ICONS;

export const PAGE_ICON: Record<Page, IconName> = {
  clock: "clock", controls: "toggleRight", weather: "cloudSun", game: "gamepad", calendar: "calendar", media: "music", focus: "timer", agents: "bot", notes: "stickyNote",
  clipboard: "clipboard", shelf: "inbox", mixer: "sliders", settings: "settings",
};

type Attrs = Record<string, string | number | undefined>;

/** One drawn part as path data. */
export function outlineOf(tag: string, a: Attrs): string {
  const n = (k: string) => Number(a[k] ?? 0);
  switch (tag) {
    case "path":
      return String(a.d);
    case "circle":
    case "ellipse": {
      const [rx, ry] = [n("r") || n("rx"), n("r") || n("ry")];
      return `M${n("cx") - rx} ${n("cy")}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0z`;
    }
    case "line":
      return `M${n("x1")} ${n("y1")}L${n("x2")} ${n("y2")}`;
    case "polyline":
    case "polygon":
      return `M${String(a.points).trim()}${tag === "polygon" ? "z" : ""}`;
    case "rect": {
      const [x0, y0, w, h, r] = [n("x"), n("y"), n("width"), n("height"), n("rx") || n("ry")];
      const turn = (x: number, y: number) => (r ? `a${r} ${r} 0 0 1 ${x} ${y}` : "");
      return `M${x0 + r} ${y0}h${w - 2 * r}${turn(r, r)}v${h - 2 * r}${turn(-r, r)}h${2 * r - w}${turn(-r, -r)}v${2 * r - h}${turn(r, -r)}z`;
    }
    default:
      throw new Error(`icon part <${tag}>`);
  }
}

const made = new Map<IconName, NativePath>();

export function iconPath(name: IconName): NativePath {
  let p = made.get(name);
  if (!p) {
    made.set(name, (p = new NativePath()));
    // Each part starts from the corner, not from where the last one ended.
    for (const [tag, a] of ICONS[name].node) p.addPath(new NativePath(outlineOf(tag, a)));
  }
  return p;
}
