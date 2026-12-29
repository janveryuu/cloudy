/**
 * Dock themes: nine matte finishes plus Liquid Glass. Every surface (bar,
 * wells, menus, tooltips, the start menu) reads the same tokens, so a theme
 * switch recolours everything in one cross-fade.
 *
 * Primary text meets WCAG AA (4.5:1) on every fill; secondary (muted) text
 * meets at least 3:1 and is only used for short secondary lines. Accent is
 * the play button and switch colour.
 */

export type DockThemeId =
  | "oat"
  | "obsidian"
  | "porcelain"
  | "cobalt"
  | "amethyst"
  | "teal"
  | "lagoon"
  | "rose"
  | "tangerine"
  | "glass";

export interface DockTheme {
  id: DockThemeId;
  label: string;
  /** Bar colour. For glass, the tint laid over refracted wallpaper. */
  fill: string;
  /** Inset wells: start slot, search, stat pills. */
  well: string;
  /** Hover / pressed state on items. */
  hover: string;
  text: string;
  muted: string;
  accent: string;
  onAccent: string;
  divider: string;
  /** Strength of the 1px top inner highlight (0..1). */
  highlight: number;
  /** Shadow under the bar (0..1). */
  shadow: number;
  dark: boolean;
}

export const DOCK_THEMES: readonly DockTheme[] = [
  {
    id: "oat",
    label: "Oat Milk",
    fill: "#e9e2d5",
    well: "#ddd5c5",
    hover: "#d3c9b7",
    text: "#2b241b",
    muted: "#5f5446",
    accent: "#2f6bff",
    onAccent: "#ffffff",
    divider: "rgb(43 36 27 / 0.14)",
    highlight: 0.7,
    shadow: 0.22,
    dark: false,
  },
  {
    id: "obsidian",
    label: "Obsidian",
    fill: "#17171a",
    well: "#232328",
    hover: "#2d2d33",
    text: "#f2f2f4",
    muted: "#a3a3ad",
    accent: "#4c8dff",
    onAccent: "#ffffff",
    divider: "rgb(255 255 255 / 0.1)",
    highlight: 0.12,
    shadow: 0.45,
    dark: true,
  },
  {
    id: "porcelain",
    label: "Porcelain",
    fill: "#f6f6f4",
    well: "#eaeae7",
    hover: "#e0e0dc",
    text: "#1d1d1f",
    muted: "#626268",
    accent: "#2f6bff",
    onAccent: "#ffffff",
    divider: "rgb(29 29 31 / 0.1)",
    highlight: 0.9,
    shadow: 0.2,
    dark: false,
  },
  {
    id: "cobalt",
    label: "Cobalt",
    fill: "#2a43b5",
    well: "#2239a1",
    hover: "#3550c4",
    text: "#ffffff",
    muted: "rgb(255 255 255 / 0.86)",
    accent: "#ffffff",
    onAccent: "#2a43b5",
    divider: "rgb(255 255 255 / 0.16)",
    highlight: 0.22,
    shadow: 0.4,
    dark: true,
  },
  {
    id: "amethyst",
    label: "Amethyst",
    fill: "#5b2a9a",
    well: "#4d2386",
    hover: "#6934ab",
    text: "#ffffff",
    muted: "rgb(255 255 255 / 0.86)",
    accent: "#ffffff",
    onAccent: "#5b2a9a",
    divider: "rgb(255 255 255 / 0.16)",
    highlight: 0.2,
    shadow: 0.4,
    dark: true,
  },
  {
    id: "teal",
    label: "Deep Teal",
    fill: "#2e6b62",
    well: "#265b53",
    hover: "#367a70",
    text: "#ffffff",
    muted: "rgb(255 255 255 / 0.86)",
    accent: "#ffffff",
    onAccent: "#2e6b62",
    divider: "rgb(255 255 255 / 0.16)",
    highlight: 0.2,
    shadow: 0.4,
    dark: true,
  },
  {
    id: "lagoon",
    label: "Lagoon",
    fill: "#1f7f99",
    well: "#1a6f86",
    hover: "#258ca8",
    text: "#ffffff",
    muted: "rgb(255 255 255 / 0.86)",
    accent: "#ffffff",
    onAccent: "#1f7f99",
    divider: "rgb(255 255 255 / 0.18)",
    highlight: 0.24,
    shadow: 0.36,
    dark: true,
  },
  {
    id: "rose",
    label: "Rose",
    fill: "#c13f74",
    well: "#ad3667",
    hover: "#cd4c81",
    text: "#ffffff",
    muted: "rgb(255 255 255 / 0.86)",
    accent: "#ffffff",
    onAccent: "#c13f74",
    divider: "rgb(255 255 255 / 0.18)",
    highlight: 0.24,
    shadow: 0.36,
    dark: true,
  },
  {
    id: "tangerine",
    label: "Tangerine",
    fill: "#c2551a",
    well: "#ad4a15",
    hover: "#cf5f22",
    text: "#ffffff",
    muted: "rgb(255 255 255 / 0.86)",
    accent: "#ffffff",
    onAccent: "#c2551a",
    divider: "rgb(255 255 255 / 0.2)",
    highlight: 0.26,
    shadow: 0.34,
    dark: true,
  },
  {
    id: "glass",
    label: "Liquid Glass",
    fill: "#ffffff",
    well: "rgb(255 255 255 / 0.16)",
    hover: "rgb(255 255 255 / 0.24)",
    text: "#ffffff",
    muted: "rgb(255 255 255 / 0.78)",
    accent: "#2f6bff",
    onAccent: "#ffffff",
    divider: "rgb(255 255 255 / 0.22)",
    highlight: 0.55,
    shadow: 0.18,
    dark: true,
  },
];

export const MATTE_COUNT = DOCK_THEMES.filter((t) => t.id !== "glass").length;

export function dockTheme(id: string | undefined): DockTheme {
  return DOCK_THEMES.find((t) => t.id === id) ?? DOCK_THEMES[0]!;
}

/**
 * Liquid Glass adapts its ink to what's behind it: dark text over a bright
 * wallpaper strip, white text over a dark one.
 */
export function glassVariant(base: DockTheme, wallLuma: number): DockTheme {
  if (base.id !== "glass") return base;
  const bright = wallLuma > 0.6;
  return bright
    ? {
        ...base,
        text: "#14161a",
        muted: "rgb(20 22 26 / 0.7)",
        well: "rgb(255 255 255 / 0.28)",
        hover: "rgb(255 255 255 / 0.42)",
        divider: "rgb(20 22 26 / 0.14)",
        dark: false,
      }
    : base;
}

/** CSS custom properties for a theme. */
export function themeVars(t: DockTheme): Record<string, string> {
  return {
    "--d-fill": t.fill,
    "--d-well": t.well,
    "--d-hover": t.hover,
    "--d-text": t.text,
    "--d-muted": t.muted,
    "--d-accent": t.accent,
    "--d-on-accent": t.onAccent,
    "--d-divider": t.divider,
    "--d-hl": `rgb(255 255 255 / ${t.highlight})`,
    // Glass menus sit on Acrylic: only a thin tint (opaque when Acrylic is off, see dock.css).
    "--d-popover": t.id === "glass" ? (t.dark ? "rgb(28 30 36 / 0.42)" : "rgb(250 250 252 / 0.5)") : t.fill,
    "--d-popover-solid": t.id === "glass" ? (t.dark ? "#1f2127" : "#f6f6f8") : t.fill,
    "--d-popover-text": t.id === "glass" ? (t.dark ? "#ffffff" : "#14161a") : t.text,
  };
}

/** "#rrggbb" → [r, g, b] in 0..1. */
export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return [1, 1, 1];
  return [parseInt(m[1]!, 16) / 255, parseInt(m[2]!, 16) / 255, parseInt(m[3]!, 16) / 255];
}

/** Mix two #rrggbb colours (t = share of b). */
function mixHex(a: string, b: [number, number, number], t: number): string {
  const [r, g, bl] = hexToRgb(a).map((c) => c * 255);
  const m = (x: number, y: number) => Math.round(x + (y - x) * t);
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${hex(m(r!, b[0]))}${hex(m(g!, b[1]))}${hex(m(bl!, b[2]))}`;
}

/**
 * Music ambience: while something plays, the bar takes on a little of the
 * cover art's colour. Dark themes take a deeper share (white ink stays
 * legible); light themes a pastel one (dark ink stays legible).
 */
export function withAmbience(t: DockTheme, art: [number, number, number] | null): DockTheme {
  if (!art || t.id === "glass") return t;
  if (t.dark) {
    const deep: [number, number, number] = [art[0] * 0.55, art[1] * 0.55, art[2] * 0.55];
    return { ...t, fill: mixHex(t.fill, deep, 0.42), well: mixHex(t.well, deep, 0.42), hover: mixHex(t.hover, deep, 0.36) };
  }
  const pastel: [number, number, number] = [art[0] * 0.35 + 255 * 0.65, art[1] * 0.35 + 255 * 0.65, art[2] * 0.35 + 255 * 0.65];
  return { ...t, fill: mixHex(t.fill, pastel, 0.5), well: mixHex(t.well, pastel, 0.4), hover: mixHex(t.hover, pastel, 0.34) };
}

/** Deep, legible base colour from an art tint. */
export function tintToBase(t: [number, number, number] | null): string {
  if (!t) return "rgb(38 40 48)";
  const [r, g, b] = t;
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const k = l > 90 ? 90 / l : 1; // keep it dark enough for white text
  return `rgb(${Math.round(r * k * 0.85)} ${Math.round(g * k * 0.85)} ${Math.round(b * k * 0.85)})`;
}

/** Bars whose stat pills carry their own colours. */
export const COLORFUL: ReadonlySet<DockThemeId> = new Set<DockThemeId>(["oat", "porcelain", "obsidian", "glass"]);
