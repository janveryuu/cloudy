import type { IslandColor, IslandMaterial } from "../lib/settings";

/**
 * Island looks: a colour plus a material. The colours share the dock's
 * names and hues so the two can match. Text meets WCAG AA (4.5:1) on every
 * colour, matte or over the worst desktop behind the live glass (skins.test.ts).
 */
export interface IslandSkin {
  id: Exclude<IslandColor, "auto" | "dock">;
  label: string;
  base: string;
  text: string;
  muted: string;
  accent: string;
  dark: boolean;
}

export const ISLAND_SKINS: IslandSkin[] = [
  { id: "onyx", label: "Onyx", base: "#050506", text: "#f5f5f7", muted: "#a5a5ad", accent: "#8ab4ff", dark: true },
  { id: "obsidian", label: "Obsidian", base: "#17171a", text: "#f2f2f4", muted: "#a9a9b2", accent: "#7fa8ff", dark: true },
  { id: "graphite", label: "Graphite", base: "#222327", text: "#f4f4f5", muted: "#c2c2c8", accent: "#9fd3ff", dark: true },
  { id: "porcelain", label: "Porcelain", base: "#f6f6f4", text: "#1d1d1f", muted: "#4f4f55", accent: "#2457e6", dark: false },
  { id: "oat", label: "Oat Milk", base: "#e9e2d5", text: "#2b241b", muted: "#4f4538", accent: "#2457e6", dark: false },
  { id: "midnight", label: "Midnight", base: "#0f1830", text: "#eef2ff", muted: "#b4bdd8", accent: "#86a8ff", dark: true },
  { id: "cobalt", label: "Cobalt", base: "#2a43b5", text: "#ffffff", muted: "#dfe5ff", accent: "#ffffff", dark: true },
  { id: "amethyst", label: "Amethyst", base: "#5b2a9a", text: "#ffffff", muted: "#eadcff", accent: "#ffffff", dark: true },
  { id: "teal", label: "Deep Teal", base: "#24574f", text: "#ffffff", muted: "#d4ece7", accent: "#ffffff", dark: true },
  { id: "lagoon", label: "Lagoon", base: "#176478", text: "#ffffff", muted: "#d6f0f6", accent: "#ffffff", dark: true },
  { id: "rose", label: "Rose", base: "#ad3466", text: "#ffffff", muted: "#ffe4ef", accent: "#ffffff", dark: true },
  { id: "tangerine", label: "Tangerine", base: "#a8460f", text: "#ffffff", muted: "#ffe6d6", accent: "#ffffff", dark: true },
  { id: "plum", label: "Plum", base: "#26141f", text: "#fff0f6", muted: "#d8b2c6", accent: "#ff93c4", dark: true },
  { id: "sage", label: "Sage", base: "#15201a", text: "#eef6f0", muted: "#aac2b3", accent: "#84dba6", dark: true },
];

export const ISLAND_MATERIALS: { id: IslandMaterial; label: string; note: string }[] = [
  { id: "matte", label: "Matte", note: "Solid and calm" },
  { id: "satin", label: "Satin", note: "A soft sheen on top" },
  { id: "glass", label: "Glass", note: "Live frosted glass" },
];

/**
 * Live glass layers, bottom to top: the blurred desktop, a veil (black under
 * dark colours, white under light ones) and the colour tint.
 */
export const GLASS = { veil: 0.6, tint: 0.55 };

/** "auto" follows Windows; "dock" follows the dock's theme (Liquid Glass → Onyx glass). */
export function resolveLook(
  color: IslandColor,
  material: IslandMaterial,
  systemDark: boolean,
  dockTheme: string,
): { skin: IslandSkin; material: IslandMaterial } {
  if (color === "dock") {
    if (dockTheme === "glass") return { skin: findSkin(systemDark ? "onyx" : "porcelain"), material: "glass" };
    return { skin: findSkin(dockTheme), material };
  }
  return { skin: resolveSkin(color, systemDark), material };
}

export function resolveSkin(color: IslandColor, systemDark: boolean): IslandSkin {
  return findSkin(color === "auto" || color === "dock" ? (systemDark ? "onyx" : "porcelain") : color);
}

function findSkin(id: string): IslandSkin {
  return ISLAND_SKINS.find((s) => s.id === id) ?? ISLAND_SKINS[0]!;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");

/** CSS variables for one look. */
export function skinVars(skin: IslandSkin, material: IslandMaterial): Record<string, string> {
  const fill = material === "glass" ? `rgb(${rgb(skin.base)} / ${GLASS.tint})` : skin.base;
  const sheen =
    material === "satin"
      ? `linear-gradient(180deg, rgb(255 255 255 / ${skin.dark ? 0.08 : 0.5}) 0%, rgb(255 255 255 / 0) 55%)`
      : material === "glass"
        ? `linear-gradient(180deg, rgb(255 255 255 / ${skin.dark ? 0.1 : 0.35}) 0%, rgb(255 255 255 / 0) 45%)`
        : "none";
  const ring = material === "matte" ? "transparent" : `rgb(255 255 255 / ${skin.dark ? 0.1 : 0.55})`;
  return {
    "--island": fill,
    "--island-solid": skin.base,
    "--island-text": skin.text,
    "--island-muted": skin.muted,
    "--island-accent": skin.accent,
    "--island-sheen": sheen,
    "--island-ring": ring,
    "--island-veil": `rgb(${skin.dark ? "0 0 0" : "255 255 255"} / ${GLASS.veil})`,
  };
}

/** Island extras with their on/off setting (Settings > Island, and the island's own settings page). */
export const ISLAND_EXTRAS = [
  { key: "island.pet", short: "Pet", title: "Pet in the island", body: "Your pet peeks out of the island while your agents work." },
  { key: "island.hud", short: "Volume & brightness", title: "Volume and brightness", body: "Show them in the island instead of Windows' pop-up." },
  { key: "island.privacy", short: "Mic & camera dots", title: "Mic and camera dots", body: "An orange dot for the microphone, green for the camera, and which app." },
  { key: "island.power", short: "Charging", title: "Charging", body: "A quick note when you plug in, unplug, or the battery is full." },
  { key: "island.downloads", short: "Downloads", title: "Finished downloads", body: "Point at the island to grab the file and drag it anywhere." },
  {
    key: "island.notifications",
    short: "Notifications",
    title: "Notifications",
    body: "Show Windows notifications in the island. Cloudy reads them on this PC only and never sends them anywhere.",
  },
] as const;
