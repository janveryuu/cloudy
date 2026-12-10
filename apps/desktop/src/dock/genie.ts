/**
 * Genie geometry. A window is a strip of rows (v = 0 top … 1 bottom, u = 0
 * left … 1 right). As progress p goes 0 → 1:
 *
 * - rows nearer the dock start travelling first (a row's own progress lags
 *   by its distance from the bottom edge), so the window pours downward;
 * - early on, the sides pinch toward the icon's width the closer a row is
 *   to the icon, which gives the funnel shape;
 * - at p = 1 every row sits inside the icon rect.
 *
 * The shader and the JS twin below must stay identical; tests use the twin.
 */

type Rect = readonly [number, number, number, number];

export const genieRows = `
float genieEase(float t) { return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) / 2.0; }
vec2 genieVertex(vec2 uv, vec4 from, vec4 to, float p) {
  float row = genieEase(clamp(p * 2.0 - (1.0 - uv.y), 0.0, 1.0));
  float y = mix(from.y + uv.y * from.w, to.y + uv.y * to.w, row);
  float span = max(abs(to.y - from.y), 1.0);
  float k = clamp((y - from.y) / span, 0.0, 1.0);
  float pinch = smoothstep(0.0, 0.45, p) * smoothstep(0.0, 1.0, k);
  float s = max(pinch, row);
  float left = mix(from.x, to.x, s);
  float right = mix(from.x + from.z, to.x + to.z, s);
  return vec2(mix(left, right, uv.x), y);
}`;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function genieVertex(u: number, v: number, from: Rect, to: Rect, p: number): [number, number] {
  const row = ease(clamp01(p * 2 - (1 - v)));
  const y = mix(from[1] + v * from[3], to[1] + v * to[3], row);
  const span = Math.max(Math.abs(to[1] - from[1]), 1);
  const k = clamp01((y - from[1]) / span);
  const pinch = smooth(0, 0.45, p) * smooth(0, 1, k);
  const s = Math.max(pinch, row);
  const left = mix(from[0], to[0], s);
  const right = mix(from[0] + from[2], to[0] + to[2], s);
  return [mix(left, right, u), y];
}

/**
 * A side dock: the genie runs in a turned frame where the dock is below, so
 * the window pours sideways into it. 0 bottom, 1 left, 2 right (as orient.ts).
 * Rects go in with `toDockFrame`; points come back with `fromDockFrame`.
 */
export function toDockFrame(side: number, r: Rect): [number, number, number, number] {
  const [x, y, w, h] = r;
  if (side === 1) return [y, -(x + w), h, w];
  if (side === 2) return [y, x, h, w];
  return [x, y, w, h];
}

export function fromDockFrame(side: number, [x, y]: readonly [number, number]): [number, number] {
  if (side === 1) return [-y, x];
  if (side === 2) return [y, x];
  return [x, y];
}

/** Shader twins of the above, plus which texture uv a frame uv shows. */
export const genieFrame = `
vec2 fromDockFrame(float side, vec2 p) {
  return side > 1.5 ? vec2(p.y, p.x) : side > 0.5 ? vec2(-p.y, p.x) : p;
}
vec2 frameUV(float side, vec2 uv) {
  return side > 1.5 ? vec2(uv.y, uv.x) : side > 0.5 ? vec2(1.0 - uv.y, uv.x) : uv;
}`;
