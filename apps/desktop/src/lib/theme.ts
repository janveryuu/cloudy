import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "./agents";
import {
  Coffee,
  Contrast,
  Feather,
  Flame,
  Flower2,
  Gem,
  Leaf,
  MoonStar,
  Sparkles,
  SunMoon,
  Sunset,
  Waves,
  type LucideIcon,
} from "lucide-react";

export interface ThemeMeta {
  /** Stored id. Never rename: saved choices and tokens.css key off it. */
  id: string;
  label: string;
  blurb: string;
  icon: LucideIcon;
  mode: "light" | "dark";
  /** Glass themes use real Windows Acrylic behind the pet menu. */
  glass?: boolean;
}

export const THEMES = [
  { id: "cream", label: "Vanilla Latte", blurb: "Warm cream and caramel", icon: Coffee, mode: "light" },
  { id: "dark", label: "Cocoa Night", blurb: "Espresso dark, ember glow", icon: Flame, mode: "dark" },
  { id: "glass", label: "Frosted Glass", blurb: "See-through, light and airy", icon: Sparkles, mode: "light", glass: true },
  { id: "glassdark", label: "Midnight Glass", blurb: "See-through, deep and dreamy", icon: Gem, mode: "dark", glass: true },
  { id: "night", label: "Blueberry Sky", blurb: "Indigo night, soft periwinkle", icon: MoonStar, mode: "dark" },
  { id: "matcha", label: "Matcha Mochi", blurb: "Fresh sage and green tea", icon: Leaf, mode: "light" },
  { id: "sakura", label: "Cherry Blossom", blurb: "Blush pink and rose", icon: Flower2, mode: "light" },
  { id: "ocean", label: "Sea Breeze", blurb: "Cool mint and teal", icon: Waves, mode: "light" },
  { id: "sunset", label: "Peach Sunset", blurb: "Plum dusk, apricot light", icon: Sunset, mode: "dark" },
  { id: "mono", label: "Ink & Paper", blurb: "Clean black and white", icon: Feather, mode: "light" },
  { id: "contrast", label: "High Contrast", blurb: "Easiest to read", icon: Contrast, mode: "dark" },
] as const satisfies readonly ThemeMeta[];

export type ThemeId = (typeof THEMES)[number]["id"];
/** What the user picked: a theme, or Auto (follow Windows light/dark). */
export type ThemeChoice = ThemeId | "auto";

export const AUTO_THEME = { id: "auto", label: "Auto", blurb: "Follows Windows light and dark", icon: SunMoon } as const;

const KEY = "cloudy.theme";
const KEY_LIGHT = "cloudy.theme.light";
const KEY_DARK = "cloudy.theme.dark";
const DEFAULT: ThemeId = "cream";
export const AUTO_DEFAULTS = { light: "cream", dark: "dark" } as const satisfies Record<"light" | "dark", ThemeId>;

export function themeMeta(id: ThemeId): ThemeMeta {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

const isThemeId = (v: unknown): v is ThemeId => typeof v === "string" && THEMES.some((t) => t.id === v);

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // Storage blocked: callers fall back to defaults.
    return null;
  }
}

function writeLocal(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Non-fatal: the theme still applies for this session.
  }
}

/*
 * The theme is saved in the core's settings so every build (dev and
 * installed have separate browser storage) and every window agrees.
 * localStorage stays as a fast cache for the first paint.
 */
const CORE_KEY: Record<string, string> = { [KEY]: "menu.theme", [KEY_LIGHT]: "menu.theme.light", [KEY_DARK]: "menu.theme.dark" };
const LOCAL_KEY: Record<string, string> = Object.fromEntries(Object.entries(CORE_KEY).map(([l, c]) => [c, l]));

function write(key: string, value: string) {
  writeLocal(key, value);
  if (isTauri()) void invoke("settings_set", { key: CORE_KEY[key], value }).catch(() => undefined);
}

let synced: Promise<void> | null = null;

/** Pull the saved theme from the core once per window; push an old local-only pick up. */
function syncFromCore(): Promise<void> {
  synced ??= invoke<Record<string, string>>("settings_get")
    .then((s) => {
      for (const [local, core] of Object.entries(CORE_KEY)) {
        const saved = s[core];
        if (saved) writeLocal(local, saved);
        else {
          const old = read(local);
          if (old) void invoke("settings_set", { key: core, value: old }).catch(() => undefined);
        }
      }
    })
    .catch(() => undefined);
  return synced;
}

/** Follow theme changes saved by any window or build. */
function useCoreTheme(onChange: (localKey: string) => void) {
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    void syncFromCore().then(() => {
      if (alive) Object.keys(CORE_KEY).forEach(onChange);
    });
    const un = listen<{ key: string; value: string }>("settings://changed", ({ payload }) => {
      const local = LOCAL_KEY[payload.key];
      if (!local || !payload.value) return;
      writeLocal(local, payload.value);
      onChange(local);
    });
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, [onChange]);
}

function readChoice(): ThemeChoice {
  const v = read(KEY);
  return v === "auto" || isThemeId(v) ? v : DEFAULT;
}

function readPair(): Record<"light" | "dark", ThemeId> {
  const l = read(KEY_LIGHT);
  const d = read(KEY_DARK);
  return { light: isThemeId(l) ? l : AUTO_DEFAULTS.light, dark: isThemeId(d) ? d : AUTO_DEFAULTS.dark };
}

const darkQuery = () => window.matchMedia?.("(prefers-color-scheme: dark)");

/** The theme that actually paints for a choice right now. */
export function resolveTheme(choice: ThemeChoice, pair = readPair(), systemDark = darkQuery()?.matches ?? false): ThemeId {
  if (choice !== "auto") return choice;
  return systemDark ? pair.dark : pair.light;
}

function apply(id: ThemeId) {
  document.documentElement.dataset.theme = id;
}

/** Cross-fade the whole window into the new theme, unless motion is reduced. */
function withFade(change: () => void) {
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (reduce || typeof doc.startViewTransition !== "function") {
    change();
    return;
  }
  try {
    doc.startViewTransition(change);
  } catch {
    change();
  }
}

/**
 * Current menu theme, persisted and applied to <html data-theme>.
 * Returns [choice, setChoice, resolved]: `choice` may be "auto"; `resolved`
 * is the theme painting now.
 */
export function useTheme(): [ThemeChoice, (t: ThemeChoice) => void, ThemeId] {
  const [choice, setChoiceState] = useState<ThemeChoice>(readChoice);
  const [pair, setPair] = useState(readPair);
  const [systemDark, setSystemDark] = useState(() => darkQuery()?.matches ?? false);
  const resolved = resolveTheme(choice, pair, systemDark);

  useEffect(() => apply(resolved), [resolved]);

  // Follow Windows light/dark (only matters for Auto, cheap either way).
  useEffect(() => {
    const q = darkQuery();
    if (!q) return;
    const on = () => setSystemDark(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);

  // Keep every window in step when another window changes the theme.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY) setChoiceState(readChoice());
      if (e.key === KEY_LIGHT || e.key === KEY_DARK) setPair(readPair());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useCoreTheme(
    useCallback((key: string) => {
      if (key === KEY) setChoiceState(readChoice());
      else setPair(readPair());
    }, []),
  );

  const setChoice = useCallback(
    (t: ThemeChoice) => {
      const next = resolveTheme(t, pair, systemDark);
      write(KEY, t);
      withFade(() => {
        apply(next);
        setChoiceState(t);
      });
    },
    [pair, systemDark],
  );

  return [choice, setChoice, resolved];
}

/** The two themes Auto switches between. Shared across windows. */
export function useAutoPair(): [Record<"light" | "dark", ThemeId>, (slot: "light" | "dark", id: ThemeId) => void] {
  const [pair, setPairState] = useState(readPair);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY_LIGHT || e.key === KEY_DARK) setPairState(readPair());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useCoreTheme(
    useCallback((key: string) => {
      if (key !== KEY) setPairState(readPair());
    }, []),
  );

  const setSlot = useCallback((slot: "light" | "dark", id: ThemeId) => {
    write(slot === "light" ? KEY_LIGHT : KEY_DARK, id);
    setPairState((p) => ({ ...p, [slot]: id }));
    // The storage event only fires in *other* windows; tell this one too.
    window.dispatchEvent(new StorageEvent("storage", { key: slot === "light" ? KEY_LIGHT : KEY_DARK }));
  }, []);

  return [pair, setSlot];
}
