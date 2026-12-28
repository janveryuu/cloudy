import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ClassicLook, PetKind } from "@cloudy/pet-rig";
import { isTauri, type AgentId } from "./agents";

export interface Settings {
  onboarded: string;
  "onboarding.step": string;
  "activity.enabled": string;
  "pet.main": PetKind;
  /** Legacy single name (migrated by the core). Read names with `petName()`. */
  "pet.name": string;
  /** Each pet's own name. Empty = its default from PET_LABEL. */
  "pet.name.cloudy": string;
  "pet.name.puff": string;
  "pet.name.nova": string;
  "pet.name.mochi": string;
  /** Classic pet's look. Missing in older saves, which then get Vanilla Bun. */
  "pet.classic": ClassicLook;
  "sounds.enabled": string;
  "island.enabled": string;
  /** Island finish: matte, satin sheen, or live frosted glass. */
  "island.material": IslandMaterial;
  "island.color": IslandColor;
  /** Island extras, "1" on / "0" off. Notifications are opt-in. */
  "island.pet": string;
  "island.hud": string;
  "island.privacy": string;
  "island.power": string;
  "island.downloads": string;
  "island.notifications": string;
  "island.devices": string;
  "island.wifi": string;
  "island.screenshots": string;
  "island.trackChange": string;
  "island.lyrics": string;
  "island.game": string;
  "island.helper": string;
  "weather.units": string;
  "dock.weather": string;
  "island.shelfExpire": string;
  "island.shelfView": string;
  autostart: string;
  lang: string;
  "perf.mode": string;
  /** "1": the resting pet is drawn without a web page (restart to change). */
  "perf.native": string;
  /** Which companions appear: pet + island, pet only, or island only. */
  "app.mode": AppMode;
  /** "1": open Cloudy Home every launch; "0": go straight to the companions. */
  "home.onLaunch": string;
  "home.look": HomeLook;
  /** Signature glass theme for Cloudy Home. */
  "home.theme": HomeTheme;
  /** Sidebar expanded, or collapsed to an icon rail. */
  "home.sidebar": "open" | "rail";
  /** Chosen in onboarding: developers get the agent features up front. */
  "user.kind": "" | "dev" | "everyday";
  /** Reminders hold during quiet hours [from, to) (local hours, 0-23). */
  "quiet.enabled": string;
  "quiet.from": string;
  "quiet.to": string;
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
  "dock.capture": string;
  "dock.clear": string;
  "dock.ambience": string;
  "dock.dnd": string;
  "dock.genie": string;
  "dock.maxApps": string;
  "dock.magnify": string;
  "dock.position": string;
  "dock.layout": string;
}

export type AppMode = "both" | "pet" | "island";
export type HomeLook = "system" | "light" | "dark";
export type HomeTheme = "sakura" | "azure";
export type IslandMaterial = "matte" | "satin" | "glass";
export type IslandColor =
  | "auto"
  | "dock"
  | "onyx"
  | "obsidian"
  | "graphite"
  | "porcelain"
  | "oat"
  | "midnight"
  | "cobalt"
  | "amethyst"
  | "teal"
  | "lagoon"
  | "rose"
  | "tangerine"
  | "plum"
  | "sage";

const DEFAULTS: Settings = {
  onboarded: "0",
  "onboarding.step": "signin",
  "activity.enabled": "0",
  "pet.main": "cloudy",
  "pet.name": "Cloudy",
  "pet.name.cloudy": "",
  "pet.name.puff": "",
  "pet.name.nova": "",
  "pet.name.mochi": "",
  "pet.classic": "vanilla",
  "sounds.enabled": "1",
  "island.enabled": "1",
  "island.material": "satin",
  "island.color": "onyx",
  "island.pet": "1",
  "island.hud": "1",
  "island.privacy": "1",
  "island.power": "1",
  "island.downloads": "1",
  "island.notifications": "0",
  "island.devices": "1",
  "island.wifi": "1",
  "island.screenshots": "1",
  "island.trackChange": "1",
  "island.lyrics": "",
  "island.game": "auto",
  "island.helper": "0",
  "weather.units": "auto",
  "dock.weather": "1",
  "island.shelfExpire": "never",
  "island.shelfView": "grid",
  autostart: "1",
  lang: "auto",
  "perf.mode": "auto",
  "perf.native": "1",
  "app.mode": "both",
  "home.onLaunch": "0",
  "home.look": "light",
  "home.theme": "sakura",
  "home.sidebar": "open",
  "user.kind": "",
  "quiet.enabled": "0",
  "quiet.from": "22",
  "quiet.to": "7",
  "dock.enabled": "0",
  "dock.theme": "oat",
  "dock.bulge": "1",
  "dock.monitors": "all",
  "dock.startWidth": "48",
  "dock.startImage": "",
  "dock.startFit": "fill",
  "dock.playerDetached": "0",
  "dock.playerPos": "",
  "dock.autohide": "1",
  "dock.winkey": "1",
  "dock.capture": "1",
  "dock.clear": "0",
  "dock.ambience": "1",
  "dock.dnd": "0",
  "dock.genie": "1",
  "dock.maxApps": "0",
  "dock.magnify": "1",
  "dock.position": "bottom",
  "dock.layout": "bar",
};

// One subscription and one initial read per window. Dozens of controls
// (including every translation hook) can share the same immutable snapshot.
let snapshot = { values: DEFAULTS, loaded: false };
let started = false;
const listeners = new Set<() => void>();
const initialChanges: Partial<Settings> = {};

function update<K extends keyof Settings>(key: K, value: Settings[K]) {
  if (!snapshot.loaded) initialChanges[key] = value;
  if (snapshot.values[key] === value) return;
  snapshot = { ...snapshot, values: { ...snapshot.values, [key]: value } };
  listeners.forEach((listener) => listener());
}

async function loadSettings() {
  let values = DEFAULTS;
  if (isTauri()) {
    await listen<{ key: keyof Settings; value: string }>("settings://changed", ({ payload }) => {
      update(payload.key, payload.value);
    }).catch(() => undefined);
    values = await invoke<Settings>("settings_get").catch(() => DEFAULTS);
  }
  snapshot = { values: { ...DEFAULTS, ...values, ...initialChanges }, loaded: true };
  listeners.forEach((listener) => listener());
}

export function subscribeSettings(listener: () => void) {
  listeners.add(listener);
  if (!started) {
    started = true;
    void loadSettings();
  }
  return () => listeners.delete(listener);
}

export const readSettings = () => snapshot;

function set<K extends keyof Settings>(key: K, value: Settings[K]) {
  update(key, value);
  if (isTauri()) void invoke("settings_set", { key, value }).catch(() => undefined);
}

export function useSettings() {
  const current = useSyncExternalStore(subscribeSettings, readSettings, readSettings);
  return [current.values, set, current.loaded] as const;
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

export const PET_NAME_MAX = 24;

/** The settings key holding one pet's name. */
export const petNameKey = (kind: PetKind) => `pet.name.${kind}` as const;

/** What a pet is called: the user's name for it, or its default. Defaults to the main pet. */
export function petName(settings: Settings, kind: PetKind = settings["pet.main"]): string {
  return settings[petNameKey(kind)]?.trim() || PET_LABEL[kind]?.name || "Cloudy";
}
