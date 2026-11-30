import { useCallback, useEffect, useState } from "react";

export const THEMES = [
  { id: "cream", label: "Cream", swatch: ["#fffcf6", "#b9612f"] },
  { id: "dark", label: "Dark", swatch: ["#1b1b20", "#ff8a5b"] },
  { id: "glass", label: "Glass", swatch: ["#dfe7f2", "#3466d6"] },
  { id: "night", label: "Night", swatch: ["#1e1f42", "#a58bff"] },
  { id: "matcha", label: "Matcha", swatch: ["#f8fbf2", "#3f7a33"] },
  { id: "sakura", label: "Sakura", swatch: ["#fff7f9", "#c8476f"] },
  { id: "ocean", label: "Ocean", swatch: ["#f5fbfd", "#0f7c99"] },
  { id: "sunset", label: "Sunset", swatch: ["#3a2238", "#ffb35c"] },
  { id: "mono", label: "Mono", swatch: ["#fafafa", "#161616"] },
  { id: "contrast", label: "High contrast", swatch: ["#000000", "#ffe14d"] },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

const KEY = "cloudy.theme";

function readStored(): ThemeId {
  try {
    const v = localStorage.getItem(KEY);
    if (v && THEMES.some((t) => t.id === v)) return v as ThemeId;
  } catch {
    // Storage blocked: fall back to the default theme.
  }
  return "cream";
}

/** Current menu theme, persisted and applied to <html data-theme>. */
export function useTheme(): [ThemeId, (t: ThemeId) => void] {
  const [theme, setThemeState] = useState<ThemeId>(readStored);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Keep every window in step when another window changes the theme.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY) setThemeState(readStored());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setTheme = useCallback((t: ThemeId) => {
    setThemeState(t);
    try {
      localStorage.setItem(KEY, t);
    } catch {
      // Non-fatal: theme still applies for this session.
    }
  }, []);

  return [theme, setTheme];
}
