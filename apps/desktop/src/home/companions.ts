import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "../lib/agents";
import type { AppMode } from "../lib/settings";

export interface CompanionsState {
  launched: boolean;
  mode: AppMode;
}

/** Whether the pet/island are out on the desktop, plus a launcher. */
export function useCompanions() {
  const [state, setState] = useState<CompanionsState | null>(isTauri() ? null : { launched: false, mode: "both" });
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<CompanionsState>("companions_state")
      .then((s) => alive && setState(s))
      .catch(() => undefined);
    const un = listen<CompanionsState>("companions://changed", ({ payload }) => setState(payload));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);
  const launch = useCallback((closeHome: boolean) => {
    setState((s) => (s ? { ...s, launched: true } : s));
    if (isTauri()) void invoke("companions_launch", { closeHome }).catch(() => undefined);
  }, []);
  return [state, launch] as const;
}

export const MODE_LABEL: Record<AppMode, { title: string; body: string }> = {
  both: { title: "Pet + island", body: "Your pet on the taskbar and the notch island at the top." },
  pet: { title: "Pet only", body: "Just your pet. No island at the top of the screen." },
  island: { title: "Island only", body: "Just the notch island: clock, music, focus, agents." },
};
