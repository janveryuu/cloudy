import type { IslandColor, IslandMaterial } from "../lib/settings";

/**
 * Island looks: a colour plus a material. Text meets WCAG AA (4.5:1) on every
 * colour, matte or over the worst desktop behind the glass (skins.test.ts).
 */
export interface IslandSkin {
  id: Exclude<IslandColor, "auto">;
  label: string;
  base: string;
  text: string;
  muted: string;
  accent: string;
  dark: boolean;
}

export const ISLAND_SKINS: IslandSkin[] = [
  { id: "obsidian", label: "Obsidian", base: "#0b0b0d", text: "#f5f5f7", muted: "#ababb3", accent: "#8ab4ff", dark: true },
  { id: "graphite", label: "Graphite", base: "#222327", text: "#f4f4f5", muted: "#c2c2c8", accent: "#9fd3ff", dark: true },
  { id: "porcelain", label: "Porcelain", base: "#f6f5f2", text: "#17171a", muted: "#4a4a52", accent: "#2457e6", dark: false },
  { id: "midnight", label: "Midnight", base: "#0f1830", text: "#eef2ff", muted: "#b4bdd8", accent: "#86a8ff", dark: true },
  { id: "plum", label: "Plum", base: "#26141f", text: "#fff0f6", muted: "#d8b2c6", accent: "#ff93c4", dark: true },
  { id: "sage", label: "Sage", base: "#15201a", text: "#eef6f0", muted: "#aac2b3", accent: "#84dba6", dark: true },
];

export const ISLAND_MATERIALS: { id: IslandMaterial; label: string; note: string }[] = [
  { id: "matte", label: "Matte", note: "Solid and calm" },
  { id: "satin", label: "Satin", note: "A soft sheen on top" },
  { id: "glass", label: "Glass", note: "See-through tint" },
];

/** Glass tint strength over the Acrylic blur. */
export const GLASS_ALPHA = { dark: 0.8, light: 0.8 };

export function resolveSkin(color: IslandColor, systemDark: boolean): IslandSkin {
  const id = color === "auto" ? (systemDark ? "obsidian" : "porcelain") : color;
  return ISLAND_SKINS.find((s) => s.id === id) ?? ISLAND_SKINS[0]!;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");

/** CSS variables for one look. */
export function skinVars(skin: IslandSkin, material: IslandMaterial): Record<string, string> {
  const a = skin.dark ? GLASS_ALPHA.dark : GLASS_ALPHA.light;
  const fill = material === "glass" ? `rgb(${rgb(skin.base)} / ${a})` : skin.base;
  const sheen =
    material === "satin"
      ? `linear-gradient(180deg, rgb(255 255 255 / ${skin.dark ? 0.09 : 0.5}) 0%, rgb(255 255 255 / 0) 55%)`
      : material === "glass"
        ? `linear-gradient(180deg, rgb(255 255 255 / ${skin.dark ? 0.06 : 0.25}) 0%, rgb(255 255 255 / 0) 40%)`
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
  };
}
