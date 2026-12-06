import catalogJson from "./catalog.json";
import { ITEM_ART } from "./items/art";
import { ItemSprite } from "./items/ItemSprite";
import { MOTIONS, type Ctx } from "./items/motion";
import type { Anchors } from "./sprites/SpritePet";

/**
 * Store items: pixel-art cutouts from assets/store/premium, built into
 * src/items by tools/build_store_art.py. Each image is placed by its pivot on
 * one of the look's anchors (anchorsOf) and moved by its motion brief
 * (items/motion.ts). Head and face items ride the pet's head; back items sit
 * behind the body; held items follow the paw; friends and auras live on the
 * stage around the pet.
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

export function slotOf(id: string): Slot | undefined {
  return CATALOG.items.find((i) => i.id === id)?.slot;
}

/** Headwear narrow enough to share the tuft; everything else hides it. */
const SHARES_TUFT: ReadonlySet<string> = new Set(["ninja_band", "comet_clip"]);
export const hidesTuft = (id: string | undefined) => !!id && !SHARES_TUFT.has(id);

const FOREHEAD: ReadonlySet<string> = new Set(["ninja_band"]);
/** Per-item size trims found in the eight-look fit check. */
const FIT: Record<string, number> = { jetpack: 0.8 };

/** Feet rest on y = 8. */
const GROUND = 8.4;

/** Where a friend stands: left of the pet, clear of the held prop and status cues. */
export function friendSpot(id: string, a: Anchors): { x: number; y: number; w: number } | null {
  const art = ITEM_ART[id];
  if (!art) return null;
  const w = art.width;
  const x = Math.max(-26 + w / 2 + 0.5, a.box.x - w * 0.42);
  const y = art.mode === "hover" ? a.box.y + a.box.h * 0.32 : GROUND;
  return { x, y, w };
}

interface LayerProps {
  id: string | undefined;
  a: Anchors;
  ctx: Ctx | null;
  uid: string;
}

/** Head or face piece, drawn in pet units inside the head's frame. */
export function WornLayer({ id, a, ctx, uid, slot }: LayerProps & { slot: "head" | "face" | "back" }) {
  const art = id ? ITEM_ART[id] : undefined;
  if (!id || !art) return null;
  // Forehead bands sit just above the eyes, below ears and tufts.
  const an = FOREHEAD.has(id) ? { x: a.face.x, y: a.face.y - 4.6 * a.face.k, k: a.head.k } : a[slot];
  const [ox, oy] = art.offset ?? [0, 0];
  return (
    <ItemSprite
      art={art}
      motion={MOTIONS[id]}
      ctx={ctx}
      uid={`${uid}-${slot}`}
      x={an.x + ox * an.k}
      y={an.y + oy * an.k}
      w={art.width * an.k * (FIT[id] ?? 1)}
      k={an.k}
    >
      {id === "jetpack" ? (P, _w, h) => <JetPlumes P={P} h={h} ctx={ctx} /> : undefined}
    </ItemSprite>
  );
}

function JetPlumes({ P, h, ctx }: { P: (u: number, v: number) => [number, number]; h: number; ctx: Ctx | null }) {
  const fx = ITEM_ART.fx_jet_exhaust;
  const host = ITEM_ART.jetpack;
  const len = ctx ? (MOTIONS.jetpack?.plume?.(ctx) ?? 0) : 0;
  if (!fx || !host?.nozzles || len < 0.02) return null;
  // A plume about as wide as one nozzle (~16% of the pack).
  const pw = (h / host.aspect) * 0.16;
  const ph = pw * fx.aspect * len;
  return (
    <>
      {host.nozzles.map(([u, v], i) => {
        const [x, y] = P(u, v);
        return (
          <image
            key={i}
            href={fx.src}
            x={x - pw * fx.pivot[0]}
            y={y - ph * fx.pivot[1]}
            width={pw}
            height={ph}
            preserveAspectRatio="none"
            opacity={Math.min(1, len * 1.4)}
          />
        );
      })}
    </>
  );
}

/** Held item; (x, y) is the paw. */
export function HandsLayer({ id, x, y, ctx, uid }: { id: string | undefined; x: number; y: number; ctx: Ctx | null; uid: string }) {
  const art = id ? ITEM_ART[id] : undefined;
  if (!id || !art) return null;
  const [ox, oy] = art.offset ?? [0, 0];
  return <ItemSprite art={art} motion={MOTIONS[id]} ctx={ctx} uid={`${uid}-hands`} x={x + ox} y={y + oy} w={art.width} />;
}

/** Companion beside the pet, on the ground or hovering. */
export function FriendLayer({ id, a, ctx, uid, lag = 0 }: LayerProps & { lag?: number }) {
  const spot = id ? friendSpot(id, a) : null;
  const art = id ? ITEM_ART[id] : undefined;
  if (!id || !art || !spot) return null;
  const ground = art.mode !== "hover";
  return (
    <g transform={lag ? `translate(${Math.round(lag * 1000) / 1000} 0)` : undefined}>
      <ellipse cx={spot.x} cy={GROUND + 0.4} rx={spot.w * 0.32} ry={0.5} fill="#1C2747" opacity={ground ? 0.12 : 0.06} />
      <ItemSprite art={art} motion={MOTIONS[id]} ctx={ctx} uid={`${uid}-friend`} x={spot.x} y={spot.y} w={spot.w} />
    </g>
  );
}

/** Aura framing the body, drawn behind the pet and its friend. */
export function AuraLayer({ id, a, ctx, uid, lift = 0 }: LayerProps & { lift?: number }) {
  const art = id ? ITEM_ART[id] : undefined;
  if (!id || !art) return null;
  const fit = Math.max(0.82, Math.min(1, (a.box.w + 13) / 39));
  const [ox, oy] = art.offset ?? [0, 0];
  const cx = 0 + ox;
  const cy = a.box.y + a.box.h / 2 + oy + lift;
  return (
    <g aria-hidden>
      <ItemSprite art={art} motion={MOTIONS[id]} ctx={ctx} uid={`${uid}-aura`} x={cx} y={cy} w={art.width * fit} />
    </g>
  );
}

/** Standalone image of one item for Store cards, fitted to a square box. */
export function ItemPreview({ id, size = 64 }: { id: string; size?: number }) {
  const art = ITEM_ART[id];
  if (!art) return <span style={{ display: "inline-block", width: size, height: size }} aria-hidden />;
  return (
    <img
      src={art.src}
      alt=""
      aria-hidden
      draggable={false}
      decoding="async"
      width={size}
      height={size}
      style={{ width: size, height: size, objectFit: "contain", display: "block" }}
    />
  );
}
