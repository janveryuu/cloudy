import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ClassicLook, PetKind } from "@cloudy/pet-rig";
import { isTauri, type AgentId } from "./agents";

export interface Settings {
  onboarded: string;
  "onboarding.step": string;
  "activity.enabled": string;
  "pet.main": PetKind;
  "pet.name": string;
  /** Classic pet's look. Missing in older saves, which then get Vanilla Bun. */
  "pet.classic": ClassicLook;
  "sounds.enabled": string;
  "island.enabled": string;
  autostart: string;
  lang: string;
  "perf.mode": string;
}

const DEFAULTS: Settings = {
  onboarded: "0",
  "onboarding.step": "pet",
  "activity.enabled": "0",
  "pet.main": "cloudy",
  "pet.name": "Cloudy",
  "pet.classic": "vanilla",
  "sounds.enabled": "1",
  "island.enabled": "1",
  autostart: "1",
  lang: "auto",
  "perf.mode": "auto",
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

/** Which agent each pet represents. Classic (mochi) follows whichever agent is busiest, or none. */
export const PET_AGENT: Record<PetKind, AgentId | null> = {
  cloudy: "claude",
  puff: "codex",
  nova: "gemini",
  mochi: null,
};

export const PET_LABEL: Record<PetKind, { name: string; blurb: string }> = {
  cloudy: { name: "Cloudy", blurb: "Claude's tangerine bun" },
  puff: { name: "Puff", blurb: "Codex's mallow bunny" },
  nova: { name: "Nova", blurb: "Gemini's comet axolotl" },
  mochi: { name: "Mochi", blurb: "Pick a look. Works with or without agents" },
};
