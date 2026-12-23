import type { Anchors } from "../sprites/SpritePet";
import { HEADS } from "../sprites/heads";
import { RIGS, type PetLook } from "../sprites/looks";
import type { SpriteSheet } from "../sprites/types";
import type { ItemArt } from "./types";

/**
 * How Store items are worn. Every head and back item names its kind of fit,
 * and its size and place come from the pet's own skull outline (heads.ts), so
 * one description fits all eight pets. fit.test.ts checks every pair.
 */

/** Part of an item's image and where the whole image would land, pet units. */
export interface Placed {
  L: number;
  T: number;
  w: number;
  h: number;
  /** Only this part of the image, [u0, v0, u1, v1]. */
  clip?: Rect;
  /** behind: under the pet. mid: on the head but under ears. front: over all. */
  layer: "behind" | "mid" | "front";
  /** Name for the motion brief. */
  piece?: string;
}
export type Rect = [number, number, number, number];

type Fit =
  /** Sits on the crown. `base`: share of the image width that touches down, at height `seat`. */
  | { kind: "top" | "brim"; share: number; base: number; seat: number }
  /** Encloses the head; the face shows through `open` = [u0, u1], clear below v. */
  | { kind: "wrap"; open: [number, number]; v: number }
  | { kind: "headphones" }
  /** A garland draped from temple to temple. */
  | { kind: "drape" }
  /** Tied round the forehead; `band` = the u range that spans the head, `v` = its lower edge. */
  | { kind: "strap"; band: [number, number]; v: number }
  | { kind: "clip"; w: number }
  | { kind: "mask" }
  | { kind: "cape" }
  /** Behind the body: `wide` times the pet's own width, so it shows on both sides; `up` lifts it by a share of its height. */
  | { kind: "pack"; wide: number; tall: number; up: number }
  | { kind: "satchel"; w: number };

export const FITS: Record<string, Fit> = {
  party_hat: { kind: "top", share: 0.56, base: 0.8, seat: 0.84 },
  crown: { kind: "top", share: 0.6, base: 0.72, seat: 0.86 },
  beanie: { kind: "brim", share: 0.9, base: 0.94, seat: 0.9 },
  wizard_hat: { kind: "brim", share: 1.02, base: 0.72, seat: 0.82 },
  pirate_hat: { kind: "brim", share: 1.02, base: 0.8, seat: 0.8 },
  pilot_helmet: { kind: "wrap", open: [0.27, 0.74], v: 0.48 },
  rainbell_hood: { kind: "wrap", open: [0.31, 0.7], v: 0.56 },
  tea_garden_bonnet: { kind: "wrap", open: [0.25, 0.67], v: 0.55 },
  headphones: { kind: "headphones" },
  flower_crown: { kind: "drape" },
  ninja_band: { kind: "strap", band: [0.03, 0.75], v: 0.58 },
  comet_clip: { kind: "clip", w: 8.4 },
  ninja_mask: { kind: "mask" },
  cape: { kind: "cape" },
  wings: { kind: "pack", wide: 1.44, tall: 1, up: 0.6 },
  moth_wings: { kind: "pack", wide: 1.36, tall: 1, up: 0.5 },
  jetpack: { kind: "pack", wide: 1.1, tall: 0.86, up: 0.6 },
  weather_satchel: { kind: "satchel", w: 8.6 },
};

/** The measurements every fit works from, in pet units. */
export interface Head {
  top: number;
  neck: number;
  /** Left and right edge of the skull at height y. */
  at(y: number): [number, number];
  /** Height at which the skull first gets this wide (its neck if it never does). */
  widthY(w: number): number;
  eyes: { L: number; R: number; T: number; B: number; mid: number; midL: number; midR: number };
  mouth: { x: number; T: number; B: number };
  body: { x: number; y: number; w: number };
}

const heads = new Map<PetLook, Head>();

export function headOf(look: PetLook, s: SpriteSheet): Head {
  const hit = heads.get(look);
  if (hit) return hit;
  const shape = HEADS[look];
  const X = (c: number) => s.ox + c * s.u;
  const Y = (c: number) => s.oy + c * s.u;
  const last = shape.rows.length - 1;
  const at = (y: number): [number, number] => {
    const [l, r] = shape.rows[Math.max(0, Math.min(last, Math.round((y - s.oy) / s.u) - shape.top))]!;
    return [X(l), X(r)];
  };
  const { eyeL, eyeR, mouth } = s.parts as Record<string, { x: number; y: number; w: number; h: number }>;
  const back = RIGS[look].back;
  const head: Head = {
    top: Y(shape.top),
    neck: Y(shape.top + last),
    at,
    widthY: (w) => {
      const i = shape.rows.findIndex(([l, r]) => (r - l) * s.u >= w);
      return Y(shape.top + (i < 0 ? last : i));
    },
    eyes: {
      L: X(eyeL!.x),
      R: X(eyeR!.x + eyeR!.w),
      T: Y(Math.min(eyeL!.y, eyeR!.y)),
      B: Y(Math.max(eyeL!.y + eyeL!.h, eyeR!.y + eyeR!.h)),
      mid: X((eyeL!.x + eyeR!.x + eyeR!.w) / 2),
      midL: X(eyeL!.x + eyeL!.w / 2),
      midR: X(eyeR!.x + eyeR!.w / 2),
    },
    mouth: { x: X(mouth!.x + mouth!.w / 2), T: Y(mouth!.y), B: Y(mouth!.y + mouth!.h) },
    body: { x: X(back[0]), y: Y(back[1]), w: back[2] * s.u },
  };
  heads.set(look, head);
  return head;
}

/** Held items shrink for the pets with small paws. */
export const heldScale = (look: PetLook) => (look === "mouse" ? 0.8 : look === "pup" ? 0.86 : 1);

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const wide = ([l, r]: [number, number]) => r - l;
const FEET = 8;
/** Bunny's skull is hidden under its ears; hats go by the width you see. */
const HAT_SCALE: Partial<Record<PetLook, number>> = { bunny: 1.2, mouse: 1.12 };

/** Where an item goes on this pet, or null when it has no fit rule (face pieces keep their anchor). */
export function fitItem(id: string, art: ItemArt, look: PetLook, s: SpriteSheet, box: Anchors["box"]): Placed[] | null {
  const fit = FITS[id];
  if (!fit) return null;
  const h = headOf(look, s);
  const { eyes } = h;
  const browY = eyes.T - 0.7;
  const brow = wide(h.at(browY)) * (HAT_SCALE[look] ?? 1);
  switch (fit.kind) {
    case "top":
    case "brim": {
      const w = Math.min(brow * fit.share, fit.kind === "top" ? 9.6 : 15.8);
      const H = w * art.aspect;
      // Rest where the head is as wide as the part that touches it, above the eyes.
      const seat = Math.min(h.widthY(w * fit.base), browY - Math.max(0, 0.94 - fit.seat) * H);
      const [l, r] = h.at(seat);
      const x = fit.kind === "top" ? (l + r) / 2 : ((l + r) / 2 + eyes.mid) / 2;
      return [{ L: x - w / 2, T: seat - fit.seat * H, w, h: H, layer: "mid" }];
    }
    case "wrap": {
      const [u0, u1] = fit.open;
      const w = Math.max((eyes.R - eyes.L + 0.3) / (u1 - u0), wide(h.at(eyes.T)) * 1.08);
      // Cover the crown above, keep the eyes clear below, never drag on the floor.
      const over = (browY - h.top + 1.1) / fit.v;
      const H = Math.min(Math.max(w * art.aspect * 0.84, over), (FEET - 0.6 - browY) / (1 - fit.v));
      return [{ L: eyes.mid - ((u0 + u1) / 2) * w, T: browY - fit.v * H, w, h: H, layer: "mid" }];
    }
    case "headphones": {
      const ear = eyes.T + (eyes.B - eyes.T) * 0.55;
      // Floppy ears hang where the cups go; the cups sit on top of them.
      const out = look === "bunny" ? 1.3 : 0;
      const [l, r] = h.at(ear).map((x, i) => (i ? x + out : x - out)) as [number, number];
      const cw = clamp(wide([l, r]) * 0.27, 3.9, 5.6);
      // Cups hug the sides of the head and stay clear of the eyes.
      const xl = Math.min(l + cw * 0.12, eyes.L - 0.35 - cw / 2);
      const xr = Math.max(r - cw * 0.12, eyes.R + 0.35 + cw / 2);
      const CUP: [Rect, Rect] = [[0, 0.43, 0.4, 1], [0.6, 0.43, 1, 1]];
      const iw = cw / 0.37;
      const ih = iw * art.aspect;
      const cupT = ear - ih * 0.27;
      // The band is stretched to run from cup to cup over the crown.
      const bw = (xr - xl) / 0.72;
      const bh = (cupT + 0.3 - h.top) / 0.25;
      return [
        { L: (xl + xr) / 2 - bw / 2, T: h.top - 0.19 * bh, w: bw, h: bh, clip: [0, 0, 1, 0.44], layer: "mid", piece: "band" },
        { L: xl - 0.205 * iw, T: ear - 0.73 * ih, w: iw, h: ih, clip: CUP[0], layer: "front", piece: "cupL" },
        { L: xr - 0.795 * iw, T: ear - 0.73 * ih, w: iw, h: ih, clip: CUP[1], layer: "front", piece: "cupR" },
      ];
    }
    case "drape": {
      const y = browY + 0.2;
      const [l, r] = h.at(y);
      const w = Math.min(wide([l, r]) * (HAT_SCALE[look] ?? 1), 19) * 1.02;
      const T = h.top - 1.3;
      return [{ L: (l + r) / 2 - w / 2, T, w, h: clamp((y - T) / 0.95, w * art.aspect * 0.7, w * art.aspect * 1.15), layer: "mid" }];
    }
    case "strap": {
      const [b0, b1] = fit.band;
      const y = eyes.T - 0.35;
      const [l, r] = h.at(y - 1.4);
      const w = (wide([l, r]) * 1.03) / (b1 - b0);
      const H = Math.min(w * art.aspect, (y - h.top + 0.6) / fit.v, 7.4);
      return [{ L: l - wide([l, r]) * 0.015 - b0 * w, T: y - fit.v * H, w, h: H, layer: "mid" }];
    }
    case "clip": {
      const y = h.top + (browY - h.top) * 0.42;
      const [, r] = h.at(y);
      const w = clamp(brow * 0.5, 6, fit.w);
      return [{ L: r - 0.62 * w, T: y - 0.55 * w * art.aspect, w, h: w * art.aspect, layer: "front" }];
    }
    case "mask": {
      // Up over the mouth, but never past the lower third of the eyes.
      const T = Math.max(Math.min(eyes.B + 0.1, h.mouth.T - 0.6), eyes.B - (eyes.B - eyes.T) * 0.28);
      const y = h.mouth.B;
      const [l, r] = h.at(y);
      const w = Math.min(wide([l, r]) * 0.98, (eyes.R - eyes.L) * 1.55);
      const H = Math.max(w * art.aspect * 0.9, h.mouth.B - T + 1.2);
      return [{ L: eyes.mid - w / 2, T, w, h: H, layer: "front" }];
    }
    case "cape": {
      const w = box.w * 1.34;
      const x = look === "turtle" ? box.x + box.w * 0.56 : h.body.x;
      const T = Math.min(h.neck - 4, h.body.y - 5);
      // The knot comes round to the front, under the chin.
      const cw = clamp(wide(h.at(h.neck)) * 0.8, 8, 12.5) / 0.48;
      const ch = cw * art.aspect;
      const chin = Math.min(h.mouth.B + 0.7, FEET - 0.2 - ch * 0.2);
      return [
        { L: x - w / 2, T, w, h: FEET + 0.9 - T, layer: "behind", piece: "cloth" },
        { L: h.mouth.x - 0.535 * cw, T: chin, w: cw, h: ch * 0.86, clip: [0.28, 0, 0.8, 0.235], layer: "front", piece: "collar" },
      ];
    }
    case "pack": {
      const w = box.w * fit.wide;
      const H = w * art.aspect * fit.tall;
      const x = look === "turtle" ? box.x + box.w * 0.62 : h.body.x;
      const y = Math.min(h.body.y, h.neck);
      return [{ L: x - w / 2, T: Math.min(y - fit.up * H, FEET + 0.4 - H), w, h: H, layer: "behind" }];
    }
    case "satchel": {
      const w = Math.min(clamp(h.body.w * 0.5, 6.4, fit.w), (FEET - 0.8 - eyes.B) / art.aspect);
      const H = w * art.aspect;
      return [{ L: h.body.x - h.body.w / 2 - w * 0.42, T: FEET - 0.6 - H, w, h: H, layer: "front" }];
    }
  }
}
