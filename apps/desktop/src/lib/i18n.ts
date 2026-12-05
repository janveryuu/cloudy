import { useCallback } from "react";
import { useSettings } from "./settings";

/**
 * UI strings. English is the source; every other language must define every
 * key (a missing one is a type error). Placeholders look like {name}.
 */
const en = {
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
  "menu.data": "Data & privacy",
  "menu.help": "Help",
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
  "update.install": "Update",
  "update.installing": "Updating",
  "update.failed": "The update didn't install. Try again later.",
};

export type StringKey = keyof typeof en;

const fil: Record<StringKey, string> = {
  "lang.label": "Wika",
  "lang.auto": "Kapareho ng Windows",
  "loading": "Naglo-load…",
  "level": "Level {n}",
  "streak": "{n} araw na sunod-sunod",
  "xp.progress": "{a} / {b} XP",
  "xp.toNext": "{n} XP pa bago mag-level {level}",
  "xp.max": "max",
  "tasks.today": "Mga gawain ngayon",
  "tasks.claim": "Kunin +15 XP",
  "tasks.claimed": "Nakuha na",
  "level.progress": "Progreso sa level",
  "menu.store": "Mga gantimpala at tindahan",
  "menu.farm": "Bukid",
  "menu.focus": "Simulan ang focus",
  "menu.pet": "Ang alaga mo",
  "menu.agents": "Ikonekta ang mga agent",
  "menu.reminders": "Mga paalala",
  "menu.theme": "Tema ng menu",
  "menu.data": "Data at privacy",
  "menu.help": "Tulong",
  "menu.lab": "Pet lab",
  "menu.quit": "Isara ang Cloudy",
  "reminder.water": "Uminom ng tubig",
  "reminder.stretch": "Mag-stretch",
  "reminder.eyes": "Ipahinga ang mata",
  "reminder.posture": "Ayusin ang upo",
  "reminder.every": "Bawat",
  "reminder.minutes": "{n} min",
  "reminder.less": "Mas madalang",
  "reminder.more": "Mas madalas",
  "reminder.note": "Humihinto ang mga paalala habang wala ka at naghihintay hanggang magsara ang mga full-screen na app.",
  "pet.main": "Pangunahing alaga",
  "pet.typeAlong": "Sabayan mo akong mag-type",
  "pet.typeAlongNote": "Bilang lang ng pindot ang tinitingnan, hindi kung anong key.",
  "pet.autostart": "Buksan kasabay ng Windows",
  "blurb.cloudy": "Tangerine bun ni Claude",
  "blurb.puff": "Mallow bunny ni Codex",
  "blurb.nova": "Comet axolotl ni Gemini",
  "blurb.mochi": "Pumili ng itsura. Gumagana kahit walang agent",
  "pet.classic": "Itsura ng Classic",
  "look.vanilla": "Vanilla Bun",
  "look.seal": "Pebble Seal",
  "look.pup": "Honey Pup",
  "look.turtle": "Clover Turtle",
  "look.mouse": "Berry Mouse",
  "welcome.step": "Hakbang {a} sa {b}",
  "welcome.skip": "Laktawan",
  "welcome.back": "Bumalik",
  "welcome.continue": "Tuloy",
  "welcome.start": "Simulan kasama si {name}",
  "welcome.pet.title": "Pumili ng kasama",
  "welcome.pet.body": "Bawat alaga ay sumusunod sa isang AI agent. Puwede mo itong palitan kahit kailan.",
  "welcome.privacy.title": "Nagbibilang ang Cloudy, hindi nagbabasa",
  "welcome.privacy.body": "Isang mabilis na pangako bago tayo magsimula.",
  "welcome.privacy.1": "Hindi kailanman ang mga prompt mo, sagot ng agent, code, o kung anong key ang pinindot mo.",
  "welcome.privacy.2": "Bilang at estado lang, gaya ng 'Gumagana si Claude' o '12 pindot'.",
  "welcome.privacy.3": "Libre, walang ads, walang tracking. Opsyonal ang cloud account.",
  "welcome.typing.title": "Sabay tayong mag-type?",
  "welcome.typing.body": "Puwedeng sumabay ang alaga mo kapag nagta-type ka at sumakay kapag nag-i-scroll ka.",
  "welcome.typing.promise": "Binibilang lang nito na may pinindot. Hindi nito nakikita kung anong key, at walang lumalabas sa PC mo.",
  "welcome.typing.on": "Buksan",
  "welcome.typing.off": "Hindi muna",
  "welcome.nudges.title": "Pumili ng mga paalala",
  "welcome.nudges.body": "Magagaan na paalala. Humihinto habang wala ka o naka-full-screen.",
  "welcome.nudges.every": "bawat {n} min",
  "welcome.agents.title": "Ikonekta ang mga agent mo",
  "welcome.agents.body": "Gumagalaw ang alaga mo kapag gumagana sila, kailangan ka nila, o tapos na sila.",
  "welcome.done.title": "Handa ka na",
  "welcome.done.menu": "I-right-click si {name} para sa menu, tindahan at settings.",
  "welcome.done.island": "Itapat ang mouse sa itaas ng screen para buksan ang island.",
  "welcome.done.water": "Uminom ng tubig kapag pinaalala. Sabay kayong magle-level up.",
  "update.ready": "Handa na ang Cloudy {version}",
  "update.install": "I-update",
  "update.installing": "Nag-a-update",
  "update.failed": "Hindi na-install ang update. Subukan ulit mamaya.",
};

export type Lang = "en" | "fil";
const DICTS: Record<Lang, Record<StringKey, string>> = { en, fil };

export function resolveLang(setting: string | undefined): Lang {
  if (setting === "en" || setting === "fil") return setting;
  const sys = (typeof navigator !== "undefined" ? navigator.language : "en").toLowerCase();
  return sys.startsWith("fil") || sys.startsWith("tl") ? "fil" : "en";
}

export function translate(lang: Lang, key: StringKey, vars?: Record<string, string | number>): string {
  const s = DICTS[lang][key] ?? en[key];
  return vars ? s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`)) : s;
}

/** `t("key", { n: 3 })` in the user's language; follows the setting live. */
export function useT() {
  const [settings] = useSettings();
  const lang = resolveLang(settings.lang);
  return useCallback((key: StringKey, vars?: Record<string, string | number>) => translate(lang, key, vars), [lang]);
}

export const LANGS: { id: "auto" | Lang; label: string }[] = [
  { id: "auto", label: "" },
  { id: "en", label: "English" },
  { id: "fil", label: "Filipino" },
];

export const _dicts = DICTS;
