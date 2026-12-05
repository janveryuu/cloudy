import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Pose } from "./engine";
import catalogJson from "./catalog.json";

/**
 * Pixel-art accessories drawn in pet space (body spans x -8..8, y -7..5,
 * feet on y = 8). Every piece uses the same ink outline as the pet so
 * outfits read as one drawing, and lives inside the body transform so it
 * squashes, tilts and bounces with the pet.
 */

export type Slot = "head" | "face" | "hands" | "back" | "friend" | "aura";
export type Rarity = "common" | "rare" | "epic" | "legendary" | "mythic";

export interface CatalogItem {
  id: string;
  name: string;
  slot: Slot;
  rarity: Rarity;
  price: number;
  minLevel: number;
  set?: string;
  reward?: boolean;
}

export interface CatalogSet {
  name: string;
  items: string[];
  aura: string;
}

export const CATALOG = catalogJson as unknown as {
  rarities: Record<Rarity, { label: string; color: string }>;
  sets: Record<string, CatalogSet>;
  items: CatalogItem[];
};

const INK = "#1C2747";
const W = 0.6; // outline width

export function slotOf(id: string): Slot | undefined {
  return CATALOG.items.find((i) => i.id === id)?.slot;
}

// ------------------------------------------------------------------ head

const HEAD: Record<string, (t: number) => ReactNode> = {
  party_hat: () => (
    <g>
      <path d="M -3.2 -7 L 0 -14 L 3.2 -7 Z" fill="#FF8FB1" stroke={INK} strokeWidth={W} strokeLinejoin="round" />
      <path d="M -2.2 -9.2 L 1.9 -8.4 M -1.2 -11.4 L 1.1 -11" stroke="#FFE066" strokeWidth={0.8} />
      <circle cx={0} cy={-14.2} r={1} fill="#FFE066" stroke={INK} strokeWidth={0.45} />
    </g>
  ),
  beanie: () => (
    <g>
      <path d="M -7.2 -6.6 V -9 Q -7.2 -12.8 0 -12.8 Q 7.2 -12.8 7.2 -9 V -6.6 Z" fill="#E8590C" stroke={INK} strokeWidth={W} />
      <rect x={-7.6} y={-8} width={15.2} height={2.2} rx={0.5} fill="#FFA94D" stroke={INK} strokeWidth={W} />
      <circle cx={0} cy={-13.4} r={1.4} fill="#FFF4E6" stroke={INK} strokeWidth={0.5} />
    </g>
  ),
  flower_crown: () => (
    <g>
      <path d="M -7 -7.2 Q 0 -9.4 7 -7.2" fill="none" stroke="#5C940D" strokeWidth={0.9} />
      {[
        [-6, "#FF8FB1"],
        [-3, "#FFE066"],
        [0, "#B197FC"],
        [3, "#FF8FB1"],
        [6, "#FFE066"],
      ].map(([x, c]) => (
        <g key={x as number} transform={`translate(${x} ${-8.3 + Math.abs(x as number) * 0.12})`}>
          {[0, 72, 144, 216, 288].map((a) => (
            <circle key={a} cx={Math.cos((a * Math.PI) / 180) * 0.75} cy={Math.sin((a * Math.PI) / 180) * 0.75} r={0.6} fill={c as string} />
          ))}
          <circle r={0.45} fill="#FFF" />
        </g>
      ))}
    </g>
  ),
  headphones: () => (
    <g>
      <path d="M -8.4 -2 V -5 Q -8.4 -12.2 0 -12.2 Q 8.4 -12.2 8.4 -5 V -2" fill="none" stroke={INK} strokeWidth={1.6} />
      <path d="M -8.4 -2 V -5 Q -8.4 -12.2 0 -12.2 Q 8.4 -12.2 8.4 -5 V -2" fill="none" stroke="#748FFC" strokeWidth={0.7} />
      <rect x={-10.2} y={-4.4} width={2.8} height={4.6} rx={1} fill="#4C6EF5" stroke={INK} strokeWidth={W} />
      <rect x={7.4} y={-4.4} width={2.8} height={4.6} rx={1} fill="#4C6EF5" stroke={INK} strokeWidth={W} />
    </g>
  ),
  crown: () => (
    <g>
      <path d="M -4 -7 V -10.6 L -2 -8.8 L 0 -11.4 L 2 -8.8 L 4 -10.6 V -7 Z" fill="#FFD43B" stroke={INK} strokeWidth={W} strokeLinejoin="round" />
      <circle cx={0} cy={-8.2} r={0.6} fill="#FF6B6B" />
      <circle cx={-2.6} cy={-7.9} r={0.4} fill="#4DABF7" />
      <circle cx={2.6} cy={-7.9} r={0.4} fill="#4DABF7" />
    </g>
  ),
  wizard_hat: (t) => (
    <g transform={`rotate(${-8 + Math.sin(t * 2) * 2} 0 -7)`}>
      <path d="M -5 -7.4 Q -1 -11 1.5 -17.5 Q 2.5 -12 5 -7.4 Z" fill="#5F3DC4" stroke={INK} strokeWidth={W} strokeLinejoin="round" />
      <ellipse cx={0} cy={-7.2} rx={8} ry={1.4} fill="#4527A0" stroke={INK} strokeWidth={W} />
      <rect x={-4.2} y={-9.1} width={8.6} height={1.3} fill="#FFD43B" />
      <path d="M 0 -13.4 l 0.4 0.9 l 1 0.1 l -0.8 0.6 l 0.3 1 l -0.9 -0.5 l -0.9 0.5 l 0.3 -1 l -0.8 -0.6 l 1 -0.1 Z" fill="#FFE066" />
    </g>
  ),
  pilot_helmet: () => (
    <g>
      <path d="M -8.6 -4.6 V -5.6 Q -8.6 -13 0 -13 Q 8.6 -13 8.6 -5.6 V -4.6 Z" fill="#F8F9FA" stroke={INK} strokeWidth={W} strokeLinejoin="round" />
      <rect x={-1.4} y={-12.9} width={2.8} height={8.2} fill="#FF922B" />
      <rect x={-8.6} y={-5.4} width={17.2} height={0.9} fill="#DEE2E6" />
      <circle cx={-8.8} cy={-5} r={1.2} fill="#FF922B" stroke={INK} strokeWidth={0.5} />
      <circle cx={8.8} cy={-5} r={1.2} fill="#FF922B" stroke={INK} strokeWidth={0.5} />
      <path d="M 5 -11.6 L 7 -14.6" stroke={INK} strokeWidth={0.5} />
      <circle cx={7.1} cy={-14.8} r={0.7} fill="#63E6BE" stroke={INK} strokeWidth={0.4} />
    </g>
  ),
  pirate_hat: () => (
    <g>
      <path d="M -9 -7 Q -6 -8.6 -5 -11.6 Q 0 -13.6 5 -11.6 Q 6 -8.6 9 -7 Q 0 -8.4 -9 -7 Z" fill="#212529" stroke={INK} strokeWidth={W} strokeLinejoin="round" />
      <path d="M -6.4 -8.6 Q 0 -9.8 6.4 -8.6" fill="none" stroke="#FCC419" strokeWidth={0.6} />
      <circle cx={0} cy={-10.6} r={0.9} fill="#F8F9FA" />
    </g>
  ),
  ninja_band: (t) => (
    <g>
      <rect x={-8.2} y={-6} width={16.4} height={1.8} fill="#2B2D42" stroke={INK} strokeWidth={0.5} />
      <rect x={-1} y={-5.9} width={2} height={1.6} fill="#C9CCD6" />
      <path
        d={`M 8 -5.2 q 2.2 ${0.6 + Math.sin(t * 7) * 0.8} 4.4 ${0.2 + Math.sin(t * 7 + 1) * 0.9} M 8 -4.8 q 2 ${1.6 + Math.sin(t * 6) * 0.6} 3.8 ${1.8 + Math.sin(t * 6 + 1) * 0.8}`}
        fill="none"
        stroke="#2B2D42"
        strokeWidth={0.9}
        strokeLinecap="round"
      />
    </g>
  ),
};

// ------------------------------------------------------------------ face

const FACE: Record<string, () => ReactNode> = {
  round_glasses: () => (
    <g fill="#FFF" fillOpacity={0.18} stroke="#8D5A2B" strokeWidth={0.55}>
      <circle cx={-3.45} cy={-1.6} r={2.2} />
      <circle cx={3.45} cy={-1.6} r={2.2} />
      <path d="M -1.25 -1.8 Q 0 -2.6 1.25 -1.8" fill="none" />
    </g>
  ),
  sunglasses: () => (
    <g>
      <rect x={-5.8} y={-3.2} width={4.6} height={3} rx={1} fill="#212529" stroke={INK} strokeWidth={0.4} />
      <rect x={1.2} y={-3.2} width={4.6} height={3} rx={1} fill="#212529" stroke={INK} strokeWidth={0.4} />
      <rect x={-1.2} y={-2.6} width={2.4} height={0.6} fill="#212529" />
      <rect x={-5.2} y={-2.9} width={1.4} height={0.5} fill="#fff" opacity={0.6} />
    </g>
  ),
  eyepatch: () => (
    <g>
      <path d="M -8 -4.6 L 7.6 1" stroke="#212529" strokeWidth={0.5} />
      <ellipse cx={-3.45} cy={-1.6} rx={2} ry={2.2} fill="#212529" />
    </g>
  ),
  ninja_mask: () => <path d="M -7.4 -0.2 H 7.4 V 3.4 H -7.4 Z" fill="#2B2D42" stroke={INK} strokeWidth={0.4} />,
};

// ----------------------------------------------------------------- hands

const HANDS: Record<string, (t: number) => ReactNode> = {
  coffee: () => (
    <g>
      <path d="M -1.5 -1.8 H 1.5 L 1.1 2.4 H -1.1 Z" fill="#E6D3B3" stroke={INK} strokeWidth={0.45} />
      <rect x={-1.7} y={-2.6} width={3.4} height={0.9} rx={0.3} fill="#5C3D2E" stroke={INK} strokeWidth={0.4} />
      <rect x={-1.3} y={-0.4} width={2.5} height={1.1} fill="#8D5A2B" />
    </g>
  ),
  wand: (t) => (
    <g transform={`rotate(${-20 + Math.sin(t * 3) * 6})`}>
      <rect x={-0.35} y={-5} width={0.7} height={7} fill="#8D5A2B" stroke={INK} strokeWidth={0.3} />
      <path d="M 0 -7.6 l 0.6 1.4 l 1.5 0.1 l -1.1 1 l 0.4 1.5 l -1.4 -0.8 l -1.4 0.8 l 0.4 -1.5 l -1.1 -1 l 1.5 -0.1 Z" fill="#FFE066" stroke={INK} strokeWidth={0.3} />
    </g>
  ),
  lightsword: (t) => (
    <g transform="rotate(-25)">
      <rect x={-0.6} y={-0.5} width={1.2} height={2.8} fill="#868E96" stroke={INK} strokeWidth={0.35} />
      <rect x={-0.55} y={-10} width={1.1} height={9.6} rx={0.5} fill="#B2F2BB" opacity={0.75 + Math.sin(t * 20) * 0.1} />
      <rect x={-0.25} y={-9.6} width={0.5} height={9.2} fill="#fff" />
    </g>
  ),
  cutlass: () => (
    <g transform="rotate(-30)">
      <path d="M -0.5 -8 Q 1.4 -4.6 0.6 -0.6 H -0.6 Z" fill="#E9ECEF" stroke={INK} strokeWidth={0.35} />
      <rect x={-1.6} y={-0.8} width={3.2} height={0.7} fill="#FAB005" stroke={INK} strokeWidth={0.3} />
      <rect x={-0.45} y={-0.1} width={0.9} height={2.2} fill="#8D5A2B" />
    </g>
  ),
  shuriken: (t) => (
    <g transform={`rotate(${t * 240})`}>
      <path d="M 0 -2.4 L 0.6 -0.6 L 2.4 0 L 0.6 0.6 L 0 2.4 L -0.6 0.6 L -2.4 0 L -0.6 -0.6 Z" fill="#ADB5BD" stroke={INK} strokeWidth={0.35} />
      <circle r={0.45} fill={INK} />
    </g>
  ),
};

// ------------------------------------------------------------------ back

const BACK: Record<string, (t: number, moving: boolean) => ReactNode> = {
  cape: (t) => (
    <path
      d={`M -6.6 -3 L 6.6 -3 L ${8.6 + Math.sin(t * 4) * 0.6} 6.6 Q 0 ${7.8 + Math.sin(t * 5) * 0.5} ${-8.6 - Math.sin(t * 4) * 0.6} 6.6 Z`}
      fill="#E03131"
      stroke={INK}
      strokeWidth={W}
      strokeLinejoin="round"
    />
  ),
  wings: (t) => {
    const flap = Math.sin(t * 5) * 10;
    const wing = "M 0 0 Q -3 -6 -8 -5 Q -6 -3 -7 -1 Q -4 -1.4 -5 1.4 Q -2 1 0 2 Z";
    return (
      <g fill="#FFF" stroke={INK} strokeWidth={0.5} strokeLinejoin="round">
        <path d={wing} transform={`translate(-6 -2) rotate(${flap})`} />
        <path d={wing} transform={`translate(6 -2) scale(-1 1) rotate(${flap})`} />
      </g>
    );
  },
  jetpack: (t, moving) => (
    <g>
      <rect x={-9.6} y={-4.6} width={3} height={7} rx={1.2} fill="#ADB5BD" stroke={INK} strokeWidth={W} />
      <rect x={6.6} y={-4.6} width={3} height={7} rx={1.2} fill="#ADB5BD" stroke={INK} strokeWidth={W} />
      {moving &&
        [-8.1, 8.1].map((x) => (
          <path key={x} d={`M ${x - 1} 2.6 Q ${x} ${5.4 + Math.sin(t * 30) * 0.8} ${x + 1} 2.6 Z`} fill="#FF922B" />
        ))}
    </g>
  ),
};

// ---------------------------------------------------------------- friend

const FRIEND: Record<string, (t: number) => ReactNode> = {
  kitten: (t) => (
    <g>
      <path d="M -2.6 0 V -3 L -2 -4.4 L -1 -3.2 H 1 L 2 -4.4 L 2.6 -3 V 0 Z" fill="#343A40" stroke={INK} strokeWidth={0.4} />
      <rect x={-1.6} y={-2.2} width={0.7} height={0.8} fill="#FFD43B" />
      <rect x={0.9} y={-2.2} width={0.7} height={0.8} fill="#FFD43B" />
      <path d={`M 2.6 -0.6 q 1.6 ${-0.6 + Math.sin(t * 3) * 0.8} 1.4 -2.6`} fill="none" stroke="#343A40" strokeWidth={0.6} strokeLinecap="round" />
    </g>
  ),
  duckling: () => (
    <g>
      <ellipse cx={0} cy={-1.4} rx={2.4} ry={1.6} fill="#FFE066" stroke={INK} strokeWidth={0.4} />
      <circle cx={-1} cy={-3.4} r={1.4} fill="#FFE066" stroke={INK} strokeWidth={0.4} />
      <path d="M -2.4 -3.4 L -3.4 -3.1 L -2.4 -2.8 Z" fill="#FF922B" />
      <circle cx={-1.3} cy={-3.7} r={0.25} fill={INK} />
    </g>
  ),
  owl: () => (
    <g>
      <path d="M -2.2 0 V -3.4 L -1.6 -4.4 L 0 -3.8 L 1.6 -4.4 L 2.2 -3.4 V 0 Z" fill="#A0522D" stroke={INK} strokeWidth={0.4} />
      <circle cx={-0.9} cy={-2.6} r={0.75} fill="#FFF" />
      <circle cx={0.9} cy={-2.6} r={0.75} fill="#FFF" />
      <circle cx={-0.9} cy={-2.6} r={0.35} fill={INK} />
      <circle cx={0.9} cy={-2.6} r={0.35} fill={INK} />
      <path d="M -0.3 -1.8 L 0 -1.2 L 0.3 -1.8 Z" fill="#FFA94D" />
    </g>
  ),
  robot: (t) => (
    <g>
      <rect x={-2} y={-4.4} width={4} height={3.4} rx={0.8} fill="#F1F3F5" stroke={INK} strokeWidth={0.4} />
      <rect x={-1.4} y={-3.6} width={2.8} height={1.4} rx={0.4} fill="#364FC7" />
      <circle cx={-0.6} cy={-2.9} r={0.25} fill="#63E6BE" opacity={0.6 + Math.sin(t * 4) * 0.4} />
      <circle cx={0.6} cy={-2.9} r={0.25} fill="#63E6BE" opacity={0.6 + Math.sin(t * 4) * 0.4} />
      <rect x={-1.4} y={-1} width={2.8} height={1} rx={0.3} fill="#CED4DA" stroke={INK} strokeWidth={0.3} />
      <path d="M 0 -4.4 V -5.4" stroke={INK} strokeWidth={0.3} />
      <circle cx={0} cy={-5.6} r={0.35} fill="#FF6B6B" />
    </g>
  ),
  parrot: () => (
    <g>
      <ellipse cx={0} cy={-2} rx={1.6} ry={2.2} fill="#40C057" stroke={INK} strokeWidth={0.4} />
      <circle cx={-0.3} cy={-3.6} r={1.2} fill="#FA5252" stroke={INK} strokeWidth={0.4} />
      <path d="M -1.4 -3.6 Q -2.2 -3.2 -1.4 -2.8 Z" fill="#FFD43B" />
      <circle cx={-0.5} cy={-3.9} r={0.22} fill={INK} />
    </g>
  ),
  frog: () => (
    <g>
      <ellipse cx={0} cy={-1.3} rx={2.6} ry={1.5} fill="#69DB7C" stroke={INK} strokeWidth={0.4} />
      <circle cx={-1.2} cy={-2.8} r={0.8} fill="#69DB7C" stroke={INK} strokeWidth={0.4} />
      <circle cx={1.2} cy={-2.8} r={0.8} fill="#69DB7C" stroke={INK} strokeWidth={0.4} />
      <circle cx={-1.2} cy={-2.8} r={0.3} fill={INK} />
      <circle cx={1.2} cy={-2.8} r={0.3} fill={INK} />
    </g>
  ),
};

// ------------------------------------------------------------------ aura

const AURA: Record<string, string> = {
  aura_arcane: "#9775FA",
  aura_stars: "#4DABF7",
  aura_waves: "#38D9A9",
  aura_moon: "#FFD43B",
};

/** Mythic aura: a soft ring with orbiting motes, drawn behind the pet. */
export function AuraLayer({ id, pose }: { id: string | undefined; pose: Pose }) {
  if (!id || !AURA[id]) return null;
  const c = AURA[id];
  const motes = 6;
  return (
    <g aria-hidden>
      <circle cx={0} cy={-1 + pose.bob} r={15} fill={c} opacity={0.12} />
      <circle cx={0} cy={-1 + pose.bob} r={13.2} fill="none" stroke={c} strokeOpacity={0.45} strokeWidth={0.5} strokeDasharray="1.2 1.6" transform={`rotate(${pose.time * 25} 0 ${-1 + pose.bob})`} />
      {Array.from({ length: motes }, (_, i) => {
        const a = pose.time * 0.9 + (i / motes) * Math.PI * 2;
        return <circle key={i} cx={Math.cos(a) * 15} cy={-1 + pose.bob + Math.sin(a) * 4.5} r={0.55 + (i % 2) * 0.25} fill={c} />;
      })}
    </g>
  );
}

export function HeadLayer({ id, t }: { id: string | undefined; t: number }) {
  return id && HEAD[id] ? <g>{HEAD[id](t)}</g> : null;
}

export function FaceLayer({ id }: { id: string | undefined }) {
  return id && FACE[id] ? <g>{FACE[id]()}</g> : null;
}

export function BackLayer({ id, t, moving }: { id: string | undefined; t: number; moving: boolean }) {
  return id && BACK[id] ? <g>{BACK[id](t, moving)}</g> : null;
}

/** Held item rides the right arm; (x, y) is the pet's paw. */
export function HandsLayer({ id, t, arm, x = 10.4, y = -0.4 }: { id: string | undefined; t: number; arm: number; x?: number; y?: number }) {
  if (!id || !HANDS[id]) return null;
  return <g transform={`translate(${x + arm * 0.6} ${y - arm * 3.2})`}>{HANDS[id](t)}</g>;
}

/** Companion hops beside the pet on the ground. */
export function FriendLayer({ id, t }: { id: string | undefined; t: number }) {
  if (!id || !FRIEND[id]) return null;
  const hop = Math.max(0, Math.sin(t * 2.4)) * 1.2;
  return (
    <g transform={`translate(-15.5 ${8.4 - hop})`}>
      <ellipse cx={0} cy={0.4 + hop} rx={2.4} ry={0.5} fill={INK} opacity={0.12} />
      {FRIEND[id](t)}
    </g>
  );
}

/** Standalone preview of one item for store cards. */
export function ItemPreview({ id, size = 64 }: { id: string; size?: number }) {
  const slot = slotOf(id);
  const t = 0.4;
  let body: ReactNode = null;
  let viewBox = "-10 -16 20 20";
  if (slot === "head") body = HEAD[id]?.(t);
  if (slot === "face") {
    body = FACE[id]?.();
    viewBox = "-8 -6 16 10";
  }
  if (slot === "hands") {
    body = HANDS[id]?.(t);
    viewBox = "-6 -11 12 14";
  }
  if (slot === "back") {
    body = BACK[id]?.(t, true);
    viewBox = "-12 -9 24 18";
  }
  if (slot === "friend") {
    body = FRIEND[id]?.(t);
    viewBox = "-4.5 -6.5 9 8";
  }
  if (slot === "aura") {
    const c = AURA[id] ?? "#999";
    body = (
      <g>
        <circle r={7} fill={c} opacity={0.2} />
        <circle r={5.4} fill="none" stroke={c} strokeWidth={0.6} strokeDasharray="1.2 1.4" />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <circle key={i} cx={Math.cos(i) * 7.2} cy={Math.sin(i) * 2.6} r={0.6} fill={c} />
        ))}
      </g>
    );
    viewBox = "-9 -9 18 18";
  }
  return <FitSvg size={size} fallback={viewBox}>{body}</FitSvg>;
}

/** Frames its drawing tightly so every preview fills its tile the same way. */
function FitSvg({ children, size, fallback }: { children: ReactNode; size: number; fallback: string }) {
  const ref = useRef<SVGGElement>(null);
  const [box, setBox] = useState(fallback);
  useLayoutEffect(() => {
    const g = ref.current;
    if (!g) return;
    try {
      const b = g.getBBox();
      if (b.width > 0 && b.height > 0) {
        const side = Math.max(b.width, b.height) * 1.18;
        const cx = b.x + b.width / 2;
        const cy = b.y + b.height / 2;
        setBox(`${cx - side / 2} ${cy - side / 2} ${side} ${side}`);
      }
    } catch {
      // getBBox can throw before layout; keep the fallback frame.
    }
  }, [children]);
  return (
    <svg viewBox={box} width={size} height={size} aria-hidden>
      <g ref={ref}>{children}</g>
    </svg>
  );
}
