import { useCallback, useEffect, useSyncExternalStore } from "react";
import { readSettings, subscribeSettings } from "./settings";
import { fil } from "./locales/fil";
import { es } from "./locales/es";
import { fr } from "./locales/fr";
import { de } from "./locales/de";
import { pt } from "./locales/pt";
import { it } from "./locales/it";
import { tr } from "./locales/tr";
import { ru } from "./locales/ru";
import { ja } from "./locales/ja";
import { ko } from "./locales/ko";
import { zh } from "./locales/zh";
import { ar } from "./locales/ar";
import { he } from "./locales/he";

/**
 * UI strings. English is the source; every other language must define every
 * key (a missing one is a type error). Placeholders look like {name}.
 */
const en = {
  "splash.waking": "Cloudy is waking up",
  "menu.dnd": "Do not disturb",
  "menu.focusShort": "Focus",
  "menu.on": "On",
  "menu.off": "Off",
  "menu.ready": "{n} ready",
  "menu.working": "{n} working",
  "menu.canBuy": "{n} to buy",
  "lang.label": "Language",
  "lang.auto": "Same as Windows",
  "loading": "Loading…",
  "level": "Level {n}",
  "streak": "{n} day streak",
  "xp.progress": "{a} / {b} XP",
  "xp.toNext": "{n} XP to level {level}",
  "xp.max": "max",
  "tasks.today": "Today's tasks",
  "tasks.claim": "Claim +15 XP",
  "tasks.claimed": "Claimed",
  "level.progress": "Level progress",
  "menu.store": "Rewards & store",
  "menu.farm": "Farm",
  "menu.focus": "Start focus",
  "menu.pet": "Your pet",
  "menu.agents": "Connect agents",
  "menu.reminders": "Reminders",
  "menu.theme": "Menu theme",
  "menu.dock": "Dock",
  "dock.use": "Use Cloudy dock",
  "dock.useNote": "Replaces the Windows taskbar. Press {keys} any time to bring the taskbar back.",
  "dock.themeCount": "Theme · {n} matte + Liquid Glass",
  "dock.bulge": "Liquid bulge",
  "dock.bulgeNote": "The dock's edge rises under your cursor.",
  "dock.showOn": "Show on",
  "dock.allScreens": "Every screen",
  "dock.mainScreen": "Main screen",
  "dock.tip": "Right-click the dock for quick themes. Right-click the Start button to use your own image or GIF, or drag its edge to stretch it.",
  "dock.label": "Cloudy dock",
  "search.placeholder": "Search or open",
  "app.openNew": "Open new window",
  "app.open": "Open",
  "app.pin": "Pin to dock",
  "app.unpin": "Unpin from dock",
  "app.closeAll": "Close all windows",
  "app.close": "Close window",
  "start.choose": "Choose image or GIF…",
  "start.choosing": "Choosing…",
  "start.fill": "Fill",
  "start.whole": "Whole image",
  "start.pet": "Show my pet instead",
  "start.reset": "Reset size",
  "bar.theme": "Theme · {name}",
  "bar.off": "Turn off dock",
  "bar.quit": "Restore taskbar and quit",
  "bar.addApps": "Add apps…",
  "bar.maxApps": "Icons on the dock",
  "bar.maxAll": "All",
  "bar.more": "{n} more apps",
  "player.label": "Music player",
  "player.dropToDock": "Let go to put it back on the dock",
  "player.unknown": "Unknown track",
  "player.previous": "Previous track",
  "player.next": "Next track",
  "player.play": "Play",
  "player.pause": "Pause",
  "player.backToDock": "Back to the dock",
  "launcher.search": "Search apps",
  "launcher.pinned": "Pinned",
  "launcher.noPins": "Right-click an app on the dock and choose Pin to dock to see it here.",
  "launcher.quick": "Quick settings",
  "launcher.none": "No apps match “{q}”.",
  "launcher.you": "You",
  "quick.wifi": "Wi-Fi",
  "quick.bluetooth": "Bluetooth",
  "quick.clear": "Clear mode",
  "quick.ambience": "Music ambience",
  "quick.dnd": "Do not disturb",
  "quick.bulge": "Bulge effect",
  "quick.capture": "Visible in captures",
  "quick.settings": "Windows settings",
  "quick.unavailable": "Not on this PC",
  "power.label": "Power",
  "power.lock": "Lock",
  "power.sleep": "Sleep",
  "power.signout": "Sign out",
  "power.restart": "Restart",
  "power.shutdown": "Shut down",
  "power.confirmSignout": "Click again to sign out",
  "power.confirmRestart": "Click again to restart",
  "power.confirmShutdown": "Click again to shut down",
  "dock.autohide": "Hide the dock automatically",
  "dock.autohideNote": "It slides away and comes back when your cursor touches the bottom of the screen.",
  "dock.winkey": "Win key opens Cloudy first",
  "dock.winkeyNote": "Press Win again for Windows Start.",
  "dock.genie": "Genie animation",
  "dock.genieNote": "Windows pour into the dock when you minimise them.",
  "menu.open": "Open",
  "menu.home": "Home",
  "menu.openStore": "Store",
  "menu.hidePet": "Hide pet",
  "menu.lab": "Pet lab",
  "menu.quit": "Quit Cloudy",
  "reminder.water": "Drink water",
  "reminder.stretch": "Stretch",
  "reminder.eyes": "Rest your eyes",
  "reminder.posture": "Posture check",
  "reminder.every": "Every",
  "reminder.minutes": "{n} min",
  "reminder.less": "Less often",
  "reminder.more": "More often",
  "reminder.note": "Reminders pause while you're away and wait until full-screen apps close.",
  "pet.main": "Main pet",
  "pet.typeAlong": "Type along with me",
  "pet.typeAlongNote": "Counts key presses only, never which keys.",
  "pet.autostart": "Start with Windows",
  "blurb.cloudy": "Claude's tangerine bun",
  "blurb.puff": "Codex's mallow bunny",
  "blurb.nova": "Gemini's comet axolotl",
  "blurb.mochi": "Pick a look. Works with or without agents",
  "pet.classic": "Classic look",
  "look.vanilla": "Vanilla Bun",
  "look.seal": "Pebble Seal",
  "look.pup": "Honey Pup",
  "look.turtle": "Clover Turtle",
  "look.mouse": "Berry Mouse",
  "welcome.step": "Step {a} of {b}",
  "welcome.skip": "Skip setup",
  "welcome.back": "Back",
  "welcome.continue": "Continue",
  "welcome.start": "Start with {name}",
  "welcome.pet.title": "Pick your buddy",
  "welcome.pet.body": "Each pet follows one AI agent. You can change this any time.",
  "welcome.privacy.title": "Cloudy counts, it never reads",
  "welcome.privacy.body": "A quick promise before we start.",
  "welcome.privacy.1": "Never your prompts, agent replies, code or which keys you press.",
  "welcome.privacy.2": "Only counts and states, like 'Claude is working' or '12 key presses'.",
  "welcome.privacy.3": "Free, no ads, no tracking. A cloud account is optional.",
  "welcome.typing.title": "Type along together?",
  "welcome.typing.body": "Your pet can tap along when you type and ride along when you scroll.",
  "welcome.typing.promise": "It only counts that a key was pressed. It never sees which key, and nothing leaves your PC.",
  "welcome.typing.on": "Turn it on",
  "welcome.typing.off": "Not now",
  "welcome.nudges.title": "Pick your nudges",
  "welcome.nudges.body": "Gentle reminders. They pause while you're away or in full-screen.",
  "welcome.nudges.every": "every {n} min",
  "welcome.agents.title": "Connect your agents",
  "welcome.agents.body": "Your pet reacts when they work, need you, or finish.",
  "welcome.done.title": "You're all set",
  "welcome.done.menu": "Right-click {name} for the menu, store and settings.",
  "welcome.done.island": "Hover the top of your screen to open the island.",
  "welcome.done.water": "Drink water when it asks. You'll both level up.",
  "update.ready": "Cloudy {version} is ready",
  "perf.label": "Performance",
  "perf.auto": "Auto",
  "perf.smooth": "Smooth",
  "perf.saver": "Battery saver",
  "perf.note": "Auto uses Battery saver on smaller PCs and while unplugged.",
  "update.install": "Update",
  "update.installing": "Updating",
  "update.failed": "The update didn't install. Try again later.",
  "tray.label": "Show hidden icons",
  "tray.unnamed": "Tray icon",
  "tray.hint": "Click to open · right-click for more",
  "bar.showDesktop": "Show desktop",
  "start.open": "Open Cloudy menu",
  "start.stretch": "Stretch the Start button",
  "app.windows": "{name}, {n} windows",
  "clock.label": "{time}, {date}. Open calendar",
  "stats.cpu": "Processor in use",
  "stats.ram": "Memory in use",
  "stats.unmute": "Unmute",
  "stats.volume": "Volume {n}%. Scroll to change, click to mute",
  "stats.off": "Off",
  "launcher.apps": "Apps",
  "app.gone": "This app is no longer on the dock.",
  "app.keep": "Keep in Dock",
  "app.quit": "Quit",
  "tray.empty": "No hidden icons right now.",
  "dock.magnify": "Magnification",
  "dock.magnifyNote": "Icons grow as your pointer passes over them",
  "bar.settings": "Dock settings…",
  "add.title": "Add to Dock",
  "add.browse": "Browse…",
  "add.search": "Search apps",
  "add.added": "{name} added to the dock.",
  "launcher.sound": "Sound",
  "launcher.mute": "Mute",
  "launcher.brightness": "Display",
  "dock.position": "Position on screen",
  "dock.posLeft": "Left",
  "dock.posBottom": "Bottom",
  "dock.layout": "Layout",
  "dock.layoutBar": "Full bar",
  "dock.layoutMac": "Icons only",
  "cal.notifications": "Notifications",
  "cal.dateTime": "Date & time settings",
  "dock.posRight": "Right",
  "stats.gpu": "Graphics in use",
  "stats.cpuShort": "CPU",
  "stats.gpuShort": "GPU",
  "stats.ramShort": "RAM",
  "stats.title": "System",
  "stats.taskManager": "Task Manager",
  "stats.disk": "Disk",
  "stats.network": "Network",
  "stats.read": "Read",
  "stats.write": "Write",
  "stats.down": "Download",
  "stats.up": "Upload",
  "stats.lastMinute": "Last minute",
  "stats.speed": "Speed",
  "stats.temp": "Temperature",
  "stats.cores": "Cores",
  "stats.threads": "Threads",
  "stats.power": "Power",
  "stats.vram": "Video memory",
  "stats.vramUse": "Video memory in use",
  "stats.memory": "Memory",
  "stats.topCpu": "Busiest apps",
  "stats.topMem": "Using the most memory",
  "stats.noGpu": "Windows doesn't report this graphics card.",
  "stats.free": "{n} GB free",
  "stats.volumeOpen": "Volume",
  "stats.volumeHint": "Click for sound options · scroll to change · middle-click to mute",
  "volume.output": "Output",
  "volume.apps": "Apps",
  "volume.settings": "Sound settings",
  "volume.muteApp": "Mute {name}",
  "volume.unmuteApp": "Unmute {name}",
  "volume.appLevel": "{name} volume",
  "net.wired": "Connected by cable",
  "net.off": "Off",
  "net.on": "On",
  "net.connected": "Connected",
  "net.notConnected": "Not connected",
  "net.showNetworks": "Show networks",
  "net.bluetoothSettings": "Bluetooth settings",
  "net.networks": "Networks",
  "net.refresh": "Look again",
  "net.turnOnHint": "Turn on Wi-Fi to see networks.",
  "net.namesHidden": "Windows hides network names until desktop apps may use your location.",
  "net.locationSettings": "Open location settings",
  "net.searching": "Looking for networks…",
  "net.settings": "Wi-Fi settings",
  "net.disconnect": "Disconnect",
  "net.join": "Join",
  "net.joinNew": "Opens Windows to enter the password",
  "net.saved": "Saved",
  "net.glyph": "Wi-Fi and tray",
  "dock.magOff": "Off",
  "dock.magSubtle": "Subtle",
  "dock.magNormal": "Normal",
  "dock.magLarge": "Large",
  "dock.showWeather": "Weather on the dock",
  "weather.change": "Change place",
  "weather.credit": "Weather by Open-Meteo",
  "weather.units": "Units",
  "weather.chip": "Weather: {temp}, {label}",
  "weather.setup": "Set up weather",
  "weather.short": "Weather",
};

export type StringKey = keyof typeof en;


export const LANG_IDS = ["en", "fil", "es", "fr", "de", "pt", "it", "tr", "ru", "ja", "ko", "zh", "ar", "he"] as const;
export type Lang = (typeof LANG_IDS)[number];

const DICTS: Record<Lang, Record<StringKey, string>> = { en, fil, es, fr, de, pt, it, tr, ru, ja, ko, zh, ar, he };

/** Languages written right to left: the UI mirrors for these. */
const RTL: ReadonlySet<Lang> = new Set<Lang>(["ar", "he"]);

export const isRtl = (lang: Lang) => RTL.has(lang);

/** Windows language tags that map onto ours. */
const ALIASES: Record<string, Lang> = { tl: "fil", iw: "he", nb: "en" };

export function resolveLang(setting: string | undefined): Lang {
  if (setting && (LANG_IDS as readonly string[]).includes(setting)) return setting as Lang;
  const sys = (typeof navigator !== "undefined" ? navigator.language : "en").toLowerCase();
  const base = sys.split("-")[0] ?? "en";
  if ((LANG_IDS as readonly string[]).includes(base)) return base as Lang;
  return ALIASES[base] ?? "en";
}

export function translate(lang: Lang, key: StringKey, vars?: Record<string, string | number>): string {
  const s = DICTS[lang][key] ?? en[key];
  return vars ? s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`)) : s;
}

/** The user's language (follows the setting live). */
export function useLang(): Lang {
  const read = () => resolveLang(readSettings().values.lang);
  return useSyncExternalStore(subscribeSettings, read, read);
}

/** `t("key", { n: 3 })` in the user's language; follows the setting live. */
export function useT() {
  const lang = useLang();
  return useCallback((key: StringKey, vars?: Record<string, string | number>) => translate(lang, key, vars), [lang]);
}

/**
 * Keeps <html lang dir> in step with the language, so text, menus and the
 * dock mirror for Arabic and Hebrew.
 */
export function useDocumentLang() {
  const lang = useLang();
  useEffect(() => {
    const el = document.documentElement;
    el.lang = lang;
    el.dir = isRtl(lang) ? "rtl" : "ltr";
  }, [lang]);
}

/** Each language in its own name. */
export const LANGS: { id: "auto" | Lang; label: string }[] = [
  { id: "auto", label: "" },
  { id: "en", label: "English" },
  { id: "fil", label: "Filipino" },
  { id: "es", label: "Español" },
  { id: "fr", label: "Français" },
  { id: "de", label: "Deutsch" },
  { id: "pt", label: "Português (Brasil)" },
  { id: "it", label: "Italiano" },
  { id: "tr", label: "Türkçe" },
  { id: "ru", label: "Русский" },
  { id: "ja", label: "日本語" },
  { id: "ko", label: "한국어" },
  { id: "zh", label: "简体中文" },
  { id: "ar", label: "العربية" },
  { id: "he", label: "עברית" },
];

export const _dicts = DICTS;
