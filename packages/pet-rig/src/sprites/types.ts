/** One movable layer of a pet sprite, in grid cells. */
export interface SpritePart {
  x: number;
  y: number;
  w: number;
  h: number;
  /** PNG data URI, one image pixel per grid cell. */
  src: string;
}

/** A pet sprite cut into parts (generated from the reference art). */
export interface SpriteSheet {
  /** Grid size in cells. */
  w: number;
  h: number;
  /** Pet units per cell. */
  u: number;
  /** Where cell (0, 0) sits in pet units. Feet rest on y = 8. */
  ox: number;
  oy: number;
  /** One art pixel, in cells (used for drawn expressions). */
  px: number;
  ink: string;
  skin: string;
  parts: Record<string, SpritePart>;
}
