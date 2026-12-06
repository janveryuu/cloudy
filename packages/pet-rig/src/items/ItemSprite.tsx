import type { ReactNode } from "react";
import type { Ctx, Fx, ItemMotion, Spark } from "./motion";
import type { ItemArt } from "./types";

const f = (n: number) => Math.round(n * 1000) / 1000;

/** SVG transform for an Fx about (px, py); distances are scaled by k. */
export function fxTransform(fx: Fx | undefined, px: number, py: number, k = 1): string | undefined {
  if (!fx) return undefined;
  const { x = 0, y = 0, r = 0, sx = 1, sy = 1, k: skew = 0 } = fx;
  if (!x && !y && !r && !skew && sx === 1 && sy === 1) return undefined;
  return `translate(${f(x * k)} ${f(y * k)}) translate(${f(px)} ${f(py)}) rotate(${f(r)}) skewX(${f(skew)}) scale(${f(sx)} ${f(sy)}) translate(${f(-px)} ${f(-py)})`;
}

interface ItemSpriteProps {
  art: ItemArt;
  /** Anchor in pet units: where the art's pivot lands. */
  x: number;
  y: number;
  /** Drawn width, pet units. */
  w: number;
  /** Scale for motion distances (the anchor's k). */
  k?: number;
  motion?: ItemMotion;
  /** Motion state, or null for a still frame (reduced motion, previews). */
  ctx: Ctx | null;
  /** Unique prefix for clip ids. */
  uid: string;
  /** Extra layers drawn in the item's moving frame (jet plumes). */
  children?: (P: (u: number, v: number) => [number, number], w: number, h: number) => ReactNode;
}

/** One Store item image, placed by its pivot and moved by its motion brief. */
export function ItemSprite({ art, x, y, w, k = 1, motion, ctx, uid, children }: ItemSpriteProps) {
  const h = w * art.aspect;
  const L = x - art.pivot[0] * w;
  const T = y - art.pivot[1] * h;
  const P = (u: number, v: number): [number, number] => [L + u * w, T + v * h];
  const piv = motion?.pivot ?? art.pivot;
  const [px, py] = P(piv[0], piv[1]);
  const fx = ctx && motion?.move ? motion.move(ctx) : undefined;
  const regions = motion?.regions;
  const image = <image href={art.src} x={f(L)} y={f(T)} width={f(w)} height={f(h)} preserveAspectRatio="none" />;

  let body: ReactNode = image;
  if (regions?.length) {
    // The art minus every region, then each region on its own pivot.
    const outer = `M${f(L)} ${f(T)}h${f(w)}v${f(h)}h${f(-w)}Z`;
    const holes = regions.map(({ rect: [u0, v0, u1, v1] }) => `M${f(L + u0 * w)} ${f(T + v0 * h)}h${f((u1 - u0) * w)}v${f((v1 - v0) * h)}h${f(-(u1 - u0) * w)}Z`).join("");
    const covered = regions.reduce((a, { rect: [u0, v0, u1, v1] }) => a + (u1 - u0) * (v1 - v0), 0);
    body = (
      <>
        <defs>
          {covered < 0.999 && (
            <clipPath id={`${uid}-b`}>
              <path d={outer + holes} clipRule="evenodd" />
            </clipPath>
          )}
          {regions.map(({ rect: [u0, v0, u1, v1] }, i) => (
            <clipPath id={`${uid}-${i}`} key={i}>
              {/* A hair of overlap hides the seam between neighbours. */}
              <rect x={f(L + u0 * w - 0.05)} y={f(T + v0 * h - 0.05)} width={f((u1 - u0) * w + 0.1)} height={f((v1 - v0) * h + 0.1)} />
            </clipPath>
          ))}
        </defs>
        {covered < 0.999 && <g clipPath={`url(#${uid}-b)`}>{image}</g>}
        {regions.map((rg, i) => {
          const [rx, ry] = P(rg.pivot[0], rg.pivot[1]);
          return (
            <g key={i} transform={ctx ? fxTransform(rg.move(ctx), rx, ry, k) : undefined}>
              <g clipPath={`url(#${uid}-${i})`}>{image}</g>
            </g>
          );
        })}
      </>
    );
  }

  const sparks = ctx && motion?.sparks ? motion.sparks(ctx) : [];
  return (
    <g transform={fxTransform(fx, px, py, k)}>
      {body}
      {children?.(P, w, h)}
      {sparks.map((s, i) => (
        <SparkMark key={i} s={s} at={P(s.u, s.v)} k={k} />
      ))}
    </g>
  );
}

function SparkMark({ s, at, k }: { s: Spark; at: [number, number]; k: number }) {
  if (s.o <= 0.01) return null;
  const x = at[0] + (s.dx ?? 0) * k;
  const y = at[1] + (s.dy ?? 0) * k;
  const z = (s.s ?? 1) * k;
  const t = `translate(${f(x)} ${f(y)}) scale(${f(z)})`;
  switch (s.kind) {
    case "dot":
      return <rect transform={t} x={-0.35} y={-0.35} width={0.7} height={0.7} fill={s.c} opacity={s.o} />;
    case "tick":
      return <rect transform={t} x={-0.15} y={-0.6} width={0.3} height={1.2} fill={s.c} opacity={s.o} />;
    case "glow":
      return <circle transform={t} r={0.8} fill={s.c} opacity={s.o * 0.55} />;
    default:
      return (
        <path
          transform={t}
          d="M 0 -1 L 0.25 -0.25 L 1 0 L 0.25 0.25 L 0 1 L -0.25 0.25 L -1 0 L -0.25 -0.25 Z"
          fill={s.c}
          opacity={s.o}
        />
      );
  }
}
