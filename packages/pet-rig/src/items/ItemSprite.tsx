import type { ReactNode } from "react";
import { Bend, Glow } from "../stage/painter";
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

const HARD = { imageRendering: "pixelated" } as const;

interface ItemSpriteProps {
  art: ItemArt;
  /** Anchor in pet units: where the art's pivot lands. */
  x: number;
  y: number;
  /** Drawn width, pet units. */
  w: number;
  /** Drawn height; defaults to the art's own proportions. */
  h?: number;
  /** Draw only this part of the image (headphone cups, a cape's collar). */
  clip?: [number, number, number, number];
  /** Name of this part in the motion brief. */
  piece?: string;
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
export function ItemSprite({ art, x, y, w, h: tall, clip, piece, k = 1, motion, ctx, uid, children }: ItemSpriteProps) {
  const h = tall ?? w * art.aspect;
  const L = x - art.pivot[0] * w;
  const T = y - art.pivot[1] * h;
  const P = (u: number, v: number): [number, number] => [L + u * w, T + v * h];
  // A part turns about its own middle, the whole item about its pivot.
  const piv = clip ? [(clip[0] + clip[2]) / 2, (clip[1] + clip[3]) / 2] as const : (motion?.pivot ?? art.pivot);
  const [px, py] = P(piv[0], piv[1]);
  const fx = !ctx ? undefined : piece ? motion?.pieces?.[piece]?.(ctx) : motion?.move?.(ctx);
  const regions = clip || motion?.bend ? undefined : motion?.regions;
  const image = <image href={art.src} x={f(L)} y={f(T)} width={f(w)} height={f(h)} preserveAspectRatio="none" {...(art.grid ? { style: HARD, "data-fine": 1 } : null)} />;

  const bend = ctx && motion?.bend && (!piece || motion.bend.piece === piece) ? motion.bend : undefined;
  let body: ReactNode = image;
  const part = (rect: readonly [number, number, number, number]) => <Bend href={art.src} x={L} y={T} width={w} height={h} part={rect} fine={art.grid} />;
  if (bend && ctx) body = <Bend href={art.src} x={L} y={T} width={w} height={h} axis={bend.axis} part={clip} fine={art.grid} at={(q) => bend.at(ctx, q) * k} />;
  else if (clip) body = part(clip);

  if (regions?.length) {
    // The art minus every region, then each region on its own pivot.
    const outer = `M${f(L)} ${f(T)}h${f(w)}v${f(h)}h${f(-w)}Z`;
    const holes = regions.map(({ rect: [u0, v0, u1, v1] }) => `M${f(L + u0 * w)} ${f(T + v0 * h)}h${f((u1 - u0) * w)}v${f((v1 - v0) * h)}h${f(-(u1 - u0) * w)}Z`).join("");
    const covered = regions.reduce((a, { rect: [u0, v0, u1, v1] }) => a + (u1 - u0) * (v1 - v0), 0);
    body = (
      <>
        {covered < 0.999 && (
          <defs>
            <clipPath id={`${uid}-b`}>
              <path d={outer + holes} clipRule="evenodd" />
            </clipPath>
          </defs>
        )}
        {covered < 0.999 && <g clipPath={`url(#${uid}-b)`}>{image}</g>}
        {regions.map((rg, i) => {
          const [rx, ry] = P(rg.pivot[0], rg.pivot[1]);
          return (
            <g key={i} transform={ctx ? fxTransform(rg.move(ctx), rx, ry, k) : undefined}>
              {part(rg.rect)}
            </g>
          );
        })}
      </>
    );
  }

  // Sparks belong to the whole item: drawn once, with its first part.
  const sparks = ctx && motion?.sparks && (!piece || motion.sparksOn === piece) ? motion.sparks(ctx) : [];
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

/** One mark of a motion brief. */
export function SparkMark({ s, at, k }: { s: Spark; at: [number, number]; k: number }) {
  if (s.o <= 0.01) return null;
  const x = at[0] + (s.dx ?? 0) * k;
  const y = at[1] + (s.dy ?? 0) * k;
  const z = (s.s ?? 1) * k;
  const t = `translate(${f(x)} ${f(y)})${s.r ? ` rotate(${f(s.r)})` : ""} scale(${f(z)})`;
  switch (s.kind) {
    case "dot":
      return <rect transform={t} x={-0.35} y={-0.35} width={0.7} height={0.7} fill={s.c} opacity={s.o} />;
    case "tick":
      return <rect transform={t} x={-0.15} y={-0.6} width={0.3} height={1.2} fill={s.c} opacity={s.o} />;
    case "glow":
      return <Glow x={x} y={y} r={z * 1.5} c={s.c} o={s.o} />;
    case "ring":
      return <circle transform={t} r={0.7} fill={s.c} fillOpacity={0.25} stroke={s.c} strokeWidth={0.28} opacity={s.o} />;
    case "note":
      return (
        <g transform={t} opacity={s.o} fill={s.c}>
          <rect x={-0.9} y={0.4} width={1} height={0.8} />
          <rect x={-0.1} y={-1.2} width={0.35} height={2.2} />
          <rect x={0.2} y={-1.2} width={0.8} height={0.45} />
          <rect x={0.65} y={-0.8} width={0.35} height={0.6} />
        </g>
      );
    case "petal":
      return <path transform={t} d="M -0.9 0 Q -0.2 -0.9 0.9 -0.1 Q 0.1 0.8 -0.9 0 Z" fill={s.c} opacity={s.o} />;
    case "puff":
      return (
        <g transform={t} opacity={s.o} fill={s.c}>
          <rect x={-0.8} y={-0.4} width={1.6} height={0.9} />
          <rect x={-0.4} y={-0.8} width={0.9} height={1.6} />
        </g>
      );
    case "cloud":
      // A whole little cloud with an outline, so it shows on light desktops too.
      return (
        <g transform={t} opacity={s.o}>
          <path d="M -2.4 0.9 V -0.1 H -1.9 V -0.7 H -1.1 V -1.4 H 0.6 V -1 H 1.5 V -0.4 H 2.3 V 0.9 Z" fill="#6F8FB5" stroke="#6F8FB5" strokeWidth={0.5} />
          <path d="M -2.4 0.9 V -0.1 H -1.9 V -0.7 H -1.1 V -1.4 H 0.6 V -1 H 1.5 V -0.4 H 2.3 V 0.9 Z" fill={s.c} />
          <rect x={-2.4} y={0.4} width={4.7} height={0.5} fill="#C5DAF0" />
        </g>
      );
    case "drop":
      return <path transform={t} d="M 0 -0.9 Q 0.65 0.1 0.45 0.5 Q 0 1 -0.45 0.5 Q -0.65 0.1 0 -0.9 Z" fill={s.c} opacity={s.o} />;
    case "bar":
      // `s` is the bar's height; it grows up from its foot.
      return <rect x={f(x - 0.28 * k)} y={f(y - z)} width={f(0.56 * k)} height={f(z)} fill={s.c} opacity={s.o} />;
    case "line":
      // From (0, 0) to `to`, in pet units.
      return <path d={`M ${f(x)} ${f(y)} L ${f(x + (s.to?.[0] ?? 0) * k)} ${f(y + (s.to?.[1] ?? 0) * k)}`} stroke={s.c} strokeWidth={f(0.22 * k)} fill="none" opacity={s.o} />;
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
