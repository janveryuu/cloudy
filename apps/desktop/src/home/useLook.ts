import { useEffect, useState } from "react";
import type { HomeLook } from "../lib/settings";

const query = () => window.matchMedia?.("(prefers-color-scheme: dark)");

/** Resolve Home's light/dark look, following Windows when set to "system". */
export function useResolvedLook(look: HomeLook): "light" | "dark" {
  const [systemDark, setSystemDark] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const mq = query();
    if (!mq) return;
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  if (look === "light" || look === "dark") return look;
  return systemDark ? "dark" : "light";
}
