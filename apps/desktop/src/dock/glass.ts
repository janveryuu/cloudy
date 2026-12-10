import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../lib/agents";
import type { DockTheme } from "./themes";

/** Windows light/dark: Liquid Glass menus follow it. */
export function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dark;
}

/**
 * Real Windows Acrylic behind this menu window while the dock wears Liquid
 * Glass. Returns whether it is on; when Windows refuses (transparency effects
 * off, Battery saver) the menu paints a solid card instead.
 */
export function useAcrylic(theme: DockTheme, dark: boolean): boolean {
  const glass = theme.id === "glass";
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<boolean>("menu_set_glass", { on: glass, dark })
      .then((ok) => alive && setOn(glass && ok))
      .catch(() => alive && setOn(false));
    return () => {
      alive = false;
    };
  }, [glass, dark]);
  return on;
}

/** Liquid Glass ink for menus over Acrylic (light or dark like Windows). */
export function glassMenuTheme(base: DockTheme, dark: boolean): DockTheme {
  if (base.id !== "glass") return base;
  return dark
    ? { ...base, text: "#ffffff", muted: "rgb(255 255 255 / 0.62)", well: "rgb(255 255 255 / 0.1)", hover: "rgb(255 255 255 / 0.14)", divider: "rgb(255 255 255 / 0.14)", dark: true }
    : { ...base, text: "#14161a", muted: "rgb(20 22 26 / 0.6)", well: "rgb(255 255 255 / 0.45)", hover: "rgb(0 0 0 / 0.07)", divider: "rgb(20 22 26 / 0.12)", dark: false };
}
