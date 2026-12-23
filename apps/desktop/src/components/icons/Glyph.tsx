import type { ReactNode } from "react";

/**
 * Cloudy's own icon set: solid two-tone shapes (white, with a softer second
 * tone) on coloured tiles. Used by the pet menu and Control Center.
 */
export type GlyphName =
  | "home" | "store" | "farm" | "lab" | "focus" | "dnd" | "theme" | "hide" | "pet" | "agents" | "bell" | "dock" | "language" | "power" | "coin" | "flame" | "check";

const S = 0.55; // second tone

const SHAPES: Record<GlyphName, ReactNode> = {
  home: (<><path d="M4.5 11.2 12 5l7.5 6.2v6.3a2.3 2.3 0 0 1-2.3 2.3H6.8a2.3 2.3 0 0 1-2.3-2.3z" opacity={S} /><path d="M11 3.6a1.6 1.6 0 0 1 2 0l8 6.5a1.4 1.4 0 0 1-1.8 2.1L12 6.4l-7.2 5.8A1.4 1.4 0 0 1 3 10.1z" /><rect x="9.8" y="13.4" width="4.4" height="6.4" rx="1.4" /></>),
  store: (<><path d="M5 8h14l1 10.2a2.3 2.3 0 0 1-2.3 2.5H6.3A2.3 2.3 0 0 1 4 18.2z" opacity={S} /><path d="M7.6 10.2V7.6a4.4 4.4 0 0 1 8.8 0v2.6a1.1 1.1 0 0 1-2.2 0V7.6a2.2 2.2 0 0 0-4.4 0v2.6a1.1 1.1 0 0 1-2.2 0z" /><path d="M12 18.2c-2-1.2-3-2.2-3-3.4 0-1.6 2-2 3-.6 1-1.4 3-1 3 .6 0 1.2-1 2.2-3 3.4z" /></>),
  farm: (<><path d="M4 18.2c2.4-2 13.6-2 16 0v.6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" opacity={S} /><path d="M10.9 17.5V12C6.5 12.3 4 9.9 3.8 6.2 8.2 5.8 10.7 7.8 11.6 10.4 12.3 6.2 15 3.7 20.2 4c.2 5-2.5 7.9-7.1 8.1v5.4a1.1 1.1 0 0 1-2.2 0z" /></>),
  lab: (<><path d="M7.7 13h8.6l2.8 4.9a1.9 1.9 0 0 1-1.7 2.8H6.6a1.9 1.9 0 0 1-1.7-2.8z" /><path d="M8.6 3.2h6.8a1.1 1.1 0 0 1 0 2.2h-.5v4.3L18 15H6l3.1-5.3V5.4h-.5a1.1 1.1 0 0 1 0-2.2z" opacity={S} /></>),
  focus: (<><circle cx="12" cy="13" r="8" opacity={S} /><path d="M9.5 2.3h5a1.1 1.1 0 0 1 0 2.2h-5a1.1 1.1 0 0 1 0-2.2z" /><path d="M12 7.5a1.2 1.2 0 0 1 1.2 1.2v3.8l2.5 1.7a1.2 1.2 0 0 1-1.3 2l-3-2a1.2 1.2 0 0 1-.6-1V8.7A1.2 1.2 0 0 1 12 7.5z" /></>),
  dnd: (<><path d="M20.3 14.6A8.7 8.7 0 1 1 9.6 3.7a7.2 7.2 0 0 0 10.7 10.9z" /><path d="M16.5 3.2l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z" opacity={S} /></>),
  theme: (<><path d="M12 3a9 9 0 1 0 0 18c1.5 0 2.2-1 1.9-2.2-.4-1.6.4-2.6 2-2.6h1.7c2.1 0 3.4-1.5 3.4-3.7C21 7 17 3 12 3z" opacity={S} /><circle cx="7.6" cy="12" r="1.5" /><circle cx="10" cy="7.7" r="1.5" /><circle cx="14.8" cy="7.7" r="1.5" /><circle cx="17.3" cy="11.7" r="1.5" /></>),
  hide: (<><path d="M2.7 12C5 7.7 8.2 5.7 12 5.7s7 2 9.3 6.3c-2.3 4.3-5.5 6.3-9.3 6.3S5 16.3 2.7 12z" opacity={S} /><circle cx="12" cy="12" r="3" /><path d="M4 3.9a1.2 1.2 0 0 1 1.7 0L20 18.3A1.2 1.2 0 0 1 18.3 20L4 5.6a1.2 1.2 0 0 1 0-1.7z" /></>),
  pet: (<><path d="M12 11.4c2.9 0 5.3 2.7 5.3 5.3 0 2-1.5 3.3-3.2 3.3-.9 0-1.4-.4-2.1-.4s-1.2.4-2.1.4c-1.7 0-3.2-1.3-3.2-3.3 0-2.6 2.4-5.3 5.3-5.3z" /><g opacity={S}><ellipse cx="5" cy="11" rx="1.9" ry="2.5" /><ellipse cx="9.3" cy="6.5" rx="1.9" ry="2.7" /><ellipse cx="14.7" cy="6.5" rx="1.9" ry="2.7" /><ellipse cx="19" cy="11" rx="1.9" ry="2.5" /></g></>),
  agents: (<><rect x="4" y="7.5" width="16" height="12" rx="4" opacity={S} /><path d="M12 2.5a1.7 1.7 0 0 1 1 3v2h-2v-2a1.7 1.7 0 0 1 1-3z" /><circle cx="9" cy="13" r="1.7" /><circle cx="15" cy="13" r="1.7" /><rect x="1.7" y="11.2" width="1.9" height="4.6" rx=".95" /><rect x="20.4" y="11.2" width="1.9" height="4.6" rx=".95" /></>),
  bell: (<><path d="M12 3a6 6 0 0 1 6 6v3.6l1.7 2.7a1.3 1.3 0 0 1-1.1 2H5.4a1.3 1.3 0 0 1-1.1-2L6 12.6V9a6 6 0 0 1 6-6z" /><path d="M9.3 18.6h5.4a2.7 2.7 0 0 1-5.4 0z" opacity={S} /></>),
  dock: (<><rect x="2.5" y="4.5" width="19" height="15" rx="3.6" opacity={S} /><rect x="5" y="13" width="14" height="4.6" rx="1.9" /></>),
  language: (<><circle cx="12" cy="12" r="9" opacity={S} /><path d="M11 3.1h2c2 2.6 3 5.6 3 8.9s-1 6.3-3 8.9h-2c-2-2.6-3-5.6-3-8.9s1-6.3 3-8.9zm1 2.3c-1.2 2-1.8 4.1-1.8 6.6s.6 4.6 1.8 6.6c1.2-2 1.8-4.1 1.8-6.6S13.2 7.4 12 5.4z" fillRule="evenodd" /><rect x="3.2" y="10.9" width="17.6" height="2.2" /></>),
  power: (<><path d="M7.3 5.8a1.2 1.2 0 0 1 .4 1.7 6.3 6.3 0 1 0 8.6 0 1.2 1.2 0 1 1 1.7-1.7 8.7 8.7 0 1 1-12.2 0 1.2 1.2 0 0 1 1.5 0z" opacity={S} /><rect x="10.8" y="2.5" width="2.4" height="9.5" rx="1.2" /></>),
  coin: (<><circle cx="12" cy="12" r="9" opacity={S} /><path d="M12 6.5l1.7 3.5 3.8.5-2.8 2.7.7 3.8-3.4-1.8L8.6 17l.7-3.8-2.8-2.7 3.8-.5z" /></>),
  flame: (<><path d="M12.5 2.5c.5 3.6 6.3 5.6 6.3 11a6.8 6.8 0 0 1-13.6 0c0-2.6 1.2-4.3 2.6-5.7.2 1.5.8 2.4 1.7 2.9 0-3.3.8-6.2 3-8.2z" opacity={S} /><path d="M12.2 11.5c.3 1.8 2.9 2.5 2.9 5a3.1 3.1 0 0 1-6.2 0c0-1.9 1.9-2.7 3.3-5z" /></>),
  check: <path d="M4.8 12.6a1.5 1.5 0 0 1 2.1-2.1l3 3 7.2-7.2a1.5 1.5 0 0 1 2.1 2.1l-8.2 8.3a1.5 1.5 0 0 1-2.1 0z" />,
};

export function Glyph({ name, size = 18 }: { name: GlyphName; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden>
      {SHAPES[name]}
    </svg>
  );
}

/** Tile colours, light to deep. White on the deeper stop stays above 3:1. */
const TINT: Record<GlyphName, [string, string]> = {
  home: ["#5aa2ff", "#2f6fe0"],
  store: ["#ff7fa8", "#d93f74"],
  farm: ["#5cc97a", "#238a47"],
  lab: ["#a78bfa", "#7446df"],
  focus: ["#ff9a5c", "#d95a1c"],
  dnd: ["#8280f0", "#4a46c4"],
  theme: ["#f58bd0", "#bf3f9b"],
  hide: ["#94a0b4", "#5b667a"],
  pet: ["#ffa25e", "#d4601e"],
  agents: ["#4fc3d9", "#177f98"],
  bell: ["#ff8178", "#d63c3c"],
  dock: ["#6f9bff", "#3c5fd6"],
  language: ["#4cc7ae", "#14836f"],
  power: ["#a3a9b5", "#626978"],
  coin: ["#ffc94d", "#b87a00"],
  flame: ["#ff9b50", "#d9480f"],
  check: ["#5cc97a", "#238a47"],
};

/** A glyph on its coloured rounded tile. */
export function IconTile({ name, size = 28, dim = false }: { name: GlyphName; size?: number; dim?: boolean }) {
  const [a, b] = TINT[name];
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center transition-[filter,opacity] duration-200"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.3,
        color: "#fff",
        background: `linear-gradient(160deg, ${a}, ${b})`,
        boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.35), 0 2px 5px -2px rgb(0 0 0 / 0.35)",
        filter: dim ? "saturate(0.35)" : undefined,
        opacity: dim ? 0.75 : 1,
      }}
    >
      <Glyph name={name} size={size * 0.64} />
    </span>
  );
}
