import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { PetKind } from "@cloudy/pet-rig";
import { isTauri, type AgentId } from "./agents";

export interface Settings {
  onboarded: string;
  "activity.enabled": string;
  "pet.main": PetKind;
  "pet.name": string;
  "sounds.enabled": string;
  "island.enabled": string;
  autostart: string;
  "dock.enabled": string;
  "dock.theme": string;
  "dock.bulge": string;
  "dock.monitors": string;
  "dock.startWidth": string;
  "dock.startImage": string;
  "dock.startFit": string;
  "dock.playerDetached": string;
  "dock.playerPos": string;
  "dock.autohide": string;
  "dock.winkey": string;
}

const DEFAULTS: Settings = {
  onboarded: "0",
  "activity.enabled": "0",
  "pet.main": "cloudy",
  "pet.name": "Cloudy",
  "sounds.enabled": "1",
  "island.enabled": "1",
  autostart: "1",
  "dock.enabled": "0",
  "dock.theme": "oat",
  "dock.bulge": "1",
  "dock.monitors": "all",
  "dock.startWidth": "48",
  "dock.startImage": "",
  "dock.startFit": "fill",
  "dock.playerDetached": "0",
  "dock.playerPos": "",
  "dock.autohide": "0",
  "dock.winkey": "1",
};

/** User settings from the core, live across windows. */
export function useSettings() {
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<Settings>("settings_get")
      .then((s) => alive && setSettings({ ...DEFAULTS, ...s }))
      .catch(() => undefined);
    const un = listen<{ key: keyof Settings; value: string }>("settings://changed", ({ payload }) =>
      setSettings((s) => ({ ...s, [payload.key]: payload.value })),
    );
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);

  const set = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => {
    setSettings((s) => ({ ...s, [key]: value }));
    if (isTauri()) void invoke("settings_set", { key, value }).catch(() => undefined);
  }, []);

  return [settings, set] as const;
}

/** Which agent each pet represents. Mochi follows whichever agent is busiest. */
export const PET_AGENT: Record<PetKind, AgentId | null> = {
  cloudy: "claude",
  puff: "codex",
  nova: "gemini",
  mochi: null,
};

export const PET_LABEL: Record<PetKind, { name: string; blurb: string }> = {
  cloudy: { name: "Cloudy", blurb: "Claude's blue buddy" },
  puff: { name: "Puff", blurb: "Codex's cloud with a cursor" },
  nova: { name: "Nova", blurb: "Gemini's floating star" },
  mochi: { name: "Mochi", blurb: "A classic, follows every agent" },
};
