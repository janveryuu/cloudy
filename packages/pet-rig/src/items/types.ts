/** Runtime art for one Store item (see tools/build_store_art.py). */
export interface ItemArt {
  /** Image URL (bundled asset). */
  src: string;
  /** Height / width of the image. */
  aspect: number;
  /** Width in pet units (head/face/back: scaled by the anchor's k). */
  width: number;
  /** Normalised point inside the image that sits on the anchor. */
  pivot: [number, number];
  /** Local offset from the anchor, pet units. */
  offset?: [number, number];
  /** One image pixel per art pixel: draw with hard edges when enlarged. */
  grid?: boolean;
  /** Friends: stand on the ground or hover beside the pet. */
  mode?: "ground" | "hover";
  /** Effects: where the jet plumes attach on the host image. */
  nozzles?: [number, number][];
}
