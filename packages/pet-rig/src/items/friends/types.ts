/** One movable part of a friend (see tools/build_friends.py). */
export interface FriendPart {
  /** Name: "body", "tail", "earL", "eye0"... */
  n: string;
  /** Where it sits on the parts sheet, pixels: x, y, width, height. */
  s: [number, number, number, number];
  /** Where it sits on the friend, 0..1: x, y, width, height. */
  b: [number, number, number, number];
  /** Joint, 0..1. */
  p: [number, number];
  /** The part it is attached to. */
  on?: string;
}

export interface FriendArt {
  src: string;
  /** Back to front. */
  parts: FriendPart[];
}
