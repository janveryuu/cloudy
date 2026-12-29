import catalogJson from "./catalog.json";
import { ITEM_ART } from "./items/art";
import { fitItem, heldScale, type Placed } from "./items/fit";
import { AURAS } from "./items/auras/effects";
import { Brush, type AuraFrame } from "./items/auras/brush";
import { Friend } from "./items/friends/Friend";
import type { FriendPose } from "./items/friends/brain";
import { ItemSprite } from "./items/ItemSprite";
import { MOTIONS, type Ctx } from "./items/motion";
import { lookFor, type ClassicLook, type PetLook } from "./sprites/looks";
import { anchorsOf, sheetOf, type Anchors } from "./sprites/SpritePet";
import { Paint } from "./stage/painter";
import type { PetKind } from "./types";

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

const SLOTS = new Map(CATALOG.items.map((i) => [i.id, i.slot]));
export function slotOf(id: string): Slot | undefined {
  return SLOTS.get(id);
}

/** Headwear narrow enough to share the tuft; everything else hides it. */
const SHARES_TUFT: ReadonlySet<string> = new Set(["ninja_band", "comet_clip"]);
export const hidesTuft = (id: string | undefined) => !!id && !SHARES_TUFT.has(id);

/** Feet rest on y = 8. */
const GROUND = 8.4;

/** Where a friend stands: left of the pet, clear of the held prop and status cues. */
export function friendSpot(id: string, a: Anchors): { x: number; y: number; w: number } | null {
  const art = ITEM_ART[id];
  if (!art) return null;
  const w = art.width * 1.2;
  const x = Math.max(-30 + w / 2, a.box.x - w * 0.46);
  const y = art.mode === "hover" ? a.box.y + a.box.h * 0.32 : GROUND;
  return { x, y, w };
}

interface LayerProps {
  id: string | undefined;
  a: Anchors;
  ctx: Ctx | null;
  uid: string;
}

const placedCache = new Map<string, Placed[] | null>();

/** An item's parts on this pet; the same every frame, so worked out once. */
export function placedOn(id: string, look: PetLook, a: Anchors): Placed[] | null {
  const key = `${look}/${id}`;
  let hit = placedCache.get(key);
  if (hit === undefined) {
    const art = ITEM_ART[id];
    hit = art ? fitItem(id, art, look, sheetOf(look), a.box) : null;
    placedCache.set(key, hit);
  }
  return hit;
}

/**
 * The parts of a head, face or back item that belong on one layer: behind the
 * pet, on the head but under its ears, or in front.
 */
export function WornLayer({ id, a, ctx, uid, slot, look, layer }: LayerProps & { slot: "head" | "face" | "back"; look: PetLook; layer: Placed["layer"] }) {
  const art = id ? ITEM_ART[id] : undefined;
  if (!id || !art) return null;
  const parts = placedOn(id, look, a);
  if (parts) {
    return (
      <>
        {parts.map((p, i) =>
          p.layer !== layer ? null : (
            <ItemSprite
              key={i}
              art={art}
              motion={MOTIONS[id]}
              ctx={ctx}
              uid={`${uid}-${slot}${i}`}
              x={p.L + art.pivot[0] * p.w}
              y={p.T + art.pivot[1] * p.h}
              w={p.w}
              h={p.h}
              clip={p.clip}
              piece={p.piece}
              k={p.w / art.width}
            >
              {id === "jetpack" ? (P, _w, h) => <JetPlumes P={P} h={h} ctx={ctx} /> : undefined}
            </ItemSprite>
          ),
        )}
      </>
    );
  }
  // Glasses and the like follow the eyes.
  if (layer !== "front") return null;
  const an = a[slot];
  const [ox, oy] = art.offset ?? [0, 0];
  return (
    <ItemSprite
      art={art}
      motion={MOTIONS[id]}
      ctx={ctx}
      uid={`${uid}-${slot}`}
      x={an.x + ox * an.k}
      y={an.y + oy * an.k}
      w={art.width * an.k}
      k={an.k}
    />
  );
}

function JetPlumes({ P, h, ctx }: { P: (u: number, v: number) => [number, number]; h: number; ctx: Ctx | null }) {
  const fx = ITEM_ART.fx_jet_exhaust;
  const host = ITEM_ART.jetpack;
  const len = ctx ? (MOTIONS.jetpack?.plume?.(ctx) ?? 0) : 0;
  if (!fx?.nozzles || !host || len < 0.02) return null;
  // A plume about as wide as one nozzle (~16% of the pack).
  const pw = (h / host.aspect) * 0.16;
  const ph = pw * fx.aspect * len;
  return (
    <>
      {fx.nozzles.map(([u, v], i) => {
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
export function HandsLayer({ id, x, y, ctx, uid, look }: { id: string | undefined; look: PetLook; x: number; y: number; ctx: Ctx | null; uid: string }) {
  const art = id ? ITEM_ART[id] : undefined;
  if (!id || !art) return null;
  const [ox, oy] = art.offset ?? [0, 0];
  const k = heldScale(look);
  return <ItemSprite art={art} motion={MOTIONS[id]} ctx={ctx} uid={`${uid}-hands`} x={x + ox * k} y={y + oy * k} w={art.width * k} k={k} />;
}

/** The friend this pet has, and the room it gets (for the engine). */
export function friendFor({ equipped, kind, classic }: { equipped?: readonly string[]; kind?: PetKind; classic?: ClassicLook | string | null }): { id: string; home: number; reach: number; half: number } | null {
  const id = equipped?.find((e) => slotOf(e) === "friend");
  if (!id) return null;
  const a = anchorsOf(lookFor(kind ?? "cloudy", classic));
  const spot = friendSpot(id, a);
  return spot && { id, home: spot.x, reach: a.box.w / 2, half: spot.w / 2 };
}

/** Companion beside the pet: walks, plays, naps, and passes behind it. */
export function FriendLayer({ id, a, uid, pose, behind }: Omit<LayerProps, "ctx"> & { pose: FriendPose | null; behind: boolean }) {
  const spot = id ? friendSpot(id, a) : null;
  const art = id ? ITEM_ART[id] : undefined;
  if (!id || !art || !spot || (pose?.behind ?? false) !== behind) return null;
  const x = pose?.x ?? spot.x;
  const y = spot.y + (pose?.y ?? 0);
  const ground = art.mode !== "hover";
  return (
    <g>
      {!pose && <ellipse cx={x} cy={GROUND + 0.4} rx={spot.w * 0.32} ry={0.5} fill="#1C2747" opacity={ground ? 0.12 : 0.06} />}
      {pose ? <Friend id={id} x={x} y={y} w={spot.w} pose={pose} shade={ground ? 0.14 : 0.07} ground={GROUND + 0.4} /> : <ItemSprite art={art} ctx={null} uid={`${uid}-friend`} x={x} y={y} w={spot.w} />}
    </g>
  );
}

/** Aura round the pet, painted in two halves: behind it and in front. */
export function AuraLayer({ id, a, ctx, uid, pose, front }: LayerProps & { pose: { time: number; flow: number; energy: number }; front: boolean }) {
  const art = id ? ITEM_ART[id] : undefined;
  const aura = id ? AURAS[id] : undefined;
  if (!id || !art || !aura) return null;
  const paint = (g: CanvasRenderingContext2D) => {
    const frame: AuraFrame = {
      // Held still, at a good moment, when motion is reduced.
      t: ctx ? pose.time : 1.3,
      s: ctx ? pose.flow : 9,
      e: ctx ? pose.energy : 0.3,
      p: ctx?.p ?? null,
      cx: 0,
      cy: a.box.y + a.box.h / 2,
      rx: Math.min(19, a.box.w / 2 + 6),
      ry: Math.min(15, a.box.h / 2 + 4),
      ground: GROUND + 0.4,
    };
    aura[front ? "front" : "back"](new Brush(g), frame);
  };
  const fit = Math.max(0.82, Math.min(1, (a.box.w + 13) / 39));
  const [ox, oy] = art.offset ?? [0, 0];
  return <Paint paint={paint}>{front ? null : <ItemSprite art={art} ctx={null} uid={`${uid}-aura`} x={ox} y={a.box.y + a.box.h / 2 + oy} w={art.width * fit} />}</Paint>;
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
      style={{ width: size, height: size, objectFit: "contain", display: "block", imageRendering: art.grid ? "pixelated" : undefined }}
    />
  );
}
