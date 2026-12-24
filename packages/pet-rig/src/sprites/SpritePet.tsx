import { memo, type ReactNode } from "react";
import type { Pose } from "../engine";
import type { Expression } from "../types";
import { SPRITES } from "./data";
import { RIGS, type LookRig, type Motion, type PetLook, type Xf } from "./looks";
import type { SpriteSheet } from "./types";

const TONGUE = "#FF7A8A";

export function sheetOf(look: PetLook): SpriteSheet {
  return SPRITES[look]!;
}

/** Where accessories attach, in pet units. */
export interface Anchors {
  head: { x: number; y: number; k: number };
  face: { x: number; y: number; k: number };
  hand: { x: number; y: number };
  back: { x: number; y: number; k: number };
  /** Sprite bounds in pet units (portrait framing, hit areas). */
  box: { x: number; y: number; w: number; h: number };
}

const anchorCache = new Map<PetLook, Anchors>();

export function anchorsOf(look: PetLook): Anchors {
  const hit = anchorCache.get(look);
  if (hit) return hit;
  const s = sheetOf(look);
  const r = RIGS[look];
  const X = (c: number) => s.ox + c * s.u;
  const Y = (c: number) => s.oy + c * s.u;
  const [l, rr] = [center(s, "eyeL"), center(s, "eyeR")];
  const a: Anchors = {
    head: { x: X(r.head[0]), y: Y(r.head[1]), k: (r.head[2] * s.u) / 16 },
    face: { x: X((l[0] + rr[0]) / 2), y: Y((l[1] + rr[1]) / 2), k: (Math.abs(rr[0] - l[0]) * s.u) / 6.9 },
    hand: { x: X(r.hand[0]), y: Y(r.hand[1]) },
    back: { x: X(r.back[0]), y: Y(r.back[1]), k: (r.back[2] * s.u) / 16 },
    box: { x: s.ox, y: s.oy, w: s.w * s.u, h: s.h * s.u },
  };
  anchorCache.set(look, a);
  return a;
}

function center(s: SpriteSheet, part: string): [number, number] {
  const p = s.parts[part];
  return p ? [p.x + p.w / 2, p.y + p.h / 2] : [s.w / 2, s.h / 2];
}

/** The pet's visible body as fractions of its drawing box (the box has empty headroom). */
export function bodyFrame(look: PetLook): { x0: number; x1: number; y0: number; y1: number } {
  const b = anchorsOf(look).box;
  return { x0: (b.x + 26) / 52, x1: (b.x + b.w + 26) / 52, y0: (b.y + 30) / 46, y1: (b.y + b.h + 30) / 46 };
}

export function motionOf(pose: Pose): Motion {
  const typing = pose.typing;
  return {
    t: pose.time,
    at: pose.actionTime,
    action: pose.action,
    amp: pose.reducedMotion ? 0.35 : 1,
    dv: Math.max(-1, Math.min(1, pose.dragVX / 800)),
    drag: pose.action === "drag",
    typing,
    burst: typing && pose.typingRate > 5,
    play: pose.action === "pat" || pose.action === "cheer",
    bored: pose.bored,
    sleep: pose.action === "sleep",
    legs: pose.legs,
    arms: pose.arms,
  };
}

interface SpritePetProps {
  look: PetLook;
  pose: Pose;
  /** Parts to hide (e.g. a curl under a hat). */
  hide?: readonly string[];
  /** Hats: under the ears of pets that have them, else like headLayer. */
  hatLayer?: ReactNode;
  /** Accessories in pet units (placed on anchorsOf(look)); they ride the head. */
  headLayer?: ReactNode;
  faceLayer?: ReactNode;
}

const NONE: string[] = [];

/** A sprite pet: reference art cut into parts, each moved by the pet's own rig. */
export function SpritePet({ look, pose, hide = NONE, hatLayer, headLayer, faceLayer }: SpritePetProps) {
  const s = sheetOf(look);
  const rig = RIGS[look];
  const xf = rig.motion(motionOf(pose));
  const order = pose.action === "sleep" && rig.sleepOrder ? rig.sleepOrder : rig.order;
  const parent = rig.parent ?? {};
  const accessories = (
    <>
      {!rig.overHat && hatLayer}
      {faceLayer}
      {headLayer}
    </>
  );
  // Accessories ride the face's parent so a moving head carries its hat.
  const faceHost = parent.face;

  const draw = (name: string, under = false): ReactNode => {
    if (name === "face") {
      return (
        <g key="face">
          <g transform={transform(xf.face, faceCenter(s), s)}>
            <Face s={s} pose={pose} xf={xf} />
          </g>
          {!faceHost && accessories}
        </g>
      );
    }
    if (name === rig.overHat?.[0] && hatLayer && !under) return [<g key="hat">{hatLayer}</g>, draw(name, true)];
    if (hide.length === 0 && rig.hatShows?.includes(name)) return null;
    const part = s.parts[name];
    const children = order.filter((c) => parent[c] === name);
    if (!part && children.length === 0) return null;
    return (
      <g key={name} transform={transform(xf[name], pivot(rig, name, s), s)}>
        {part && !hide.includes(name) && <PartImage s={s} name={name} />}
        {children.map((c) => draw(c))}
        {faceHost === name && accessories}
      </g>
    );
  };

  return (
    <g transform={transform(xf.root, pivot(rig, "root", s), s)}>
      {order.filter((n) => !parent[n]).map((n) => draw(n))}
    </g>
  );
}

/** Sprite images never change between frames, so React can skip them. */
const PartImage = memo(function PartImage({ s, name }: { s: SpriteSheet; name: string }) {
  const p = s.parts[name]!;
  return (
    <image
      href={p.src}
      x={s.ox + p.x * s.u}
      y={s.oy + p.y * s.u}
      width={p.w * s.u}
      height={p.h * s.u}
      preserveAspectRatio="none"
      style={PIXELATED}
    />
  );
});

const PIXELATED = { imageRendering: "pixelated" } as const;

function pivot(rig: LookRig, name: string, s: SpriteSheet): [number, number] {
  const p = rig.pivots[name];
  if (p) return p;
  const part = s.parts[name];
  return part ? [part.x + part.w / 2, part.y + part.h / 2] : [s.w / 2, s.h];
}

function faceCenter(s: SpriteSheet): [number, number] {
  const l = center(s, "eyeL");
  const r = center(s, "eyeR");
  return [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2];
}

/** SVG transform for an Xf about a pivot given in cells. */
function transform(x: Xf | undefined, piv: [number, number], s: SpriteSheet): string | undefined {
  if (!x) return undefined;
  const { x: dx = 0, y: dy = 0, r = 0, sx = 1, sy = 1 } = x;
  if (!dx && !dy && !r && sx === 1 && sy === 1) return undefined;
  const px = s.ox + piv[0] * s.u;
  const py = s.oy + piv[1] * s.u;
  return `translate(${f(dx * s.u)} ${f(dy * s.u)}) translate(${f(px)} ${f(py)}) rotate(${f(r)}) scale(${f(sx)} ${f(sy)}) translate(${f(-px)} ${f(-py)})`;
}

const f = (n: number) => Math.round(n * 1000) / 1000;

// -------------------------------------------------------------------- face

const OPEN: ReadonlySet<Expression> = new Set(["neutral", "surprised", "focused", "fierce", "sad"]);
const IMAGE_MOUTH: ReadonlySet<Expression> = new Set(["neutral", "happy", "melt"]);

function Face({ s, pose, xf }: { s: SpriteSheet; pose: Pose; xf: Record<string, Xf> }) {
  const e = pose.expression;
  const p = s.px * s.u; // one art pixel in pet units
  const eyeShift = { x: (xf.eyes?.x ?? 0) + pose.lookX * s.px * 0.7, y: (xf.eyes?.y ?? 0) + pose.lookY * s.px * 0.45 };
  return (
    <g>
      <g transform={`translate(${f(eyeShift.x * s.u)} ${f(eyeShift.y * s.u)})`}>
        {(["eyeL", "eyeR"] as const).map((name, side) => {
          const part = s.parts[name];
          if (!part) return null;
          const cx = s.ox + (part.x + part.w / 2) * s.u;
          const cy = s.oy + (part.y + part.h / 2) * s.u;
          const w = part.w * s.u;
          if (OPEN.has(e)) {
            const grow = e === "surprised" ? 1.12 : 1;
            const sy = Math.max(0.12, pose.eyeOpen) * grow * (e === "sad" ? 0.8 : 1);
            return (
              <g key={name}>
                <g transform={`translate(${f(cx)} ${f(cy)}) scale(${grow} ${f(sy)}) translate(${f(-cx)} ${f(-cy)})`}>
                  <PartImage s={s} name={name} />
                </g>
                {(e === "focused" || e === "fierce" || e === "sad") && (
                  <rect
                    x={cx - w * 0.45}
                    y={s.oy + part.y * s.u - p * 1.6}
                    width={w * 0.9}
                    height={p}
                    fill={s.ink}
                    transform={`rotate(${(e === "fierce" ? 16 : e === "sad" ? -14 : 9) * (side === 0 ? 1 : -1)} ${f(cx)} ${f(s.oy + part.y * s.u - p)})`}
                  />
                )}
              </g>
            );
          }
          return <DrawnEye key={name} e={e} cx={cx} cy={cy} w={w} p={p} ink={s.ink} t={pose.time} />;
        })}
      </g>
      <g transform={xf.mouth ? `translate(${f((xf.mouth.x ?? 0) * s.u)} ${f((xf.mouth.y ?? 0) * s.u)})` : undefined}>
        {IMAGE_MOUTH.has(e) && s.parts.mouth ? <PartImage s={s} name="mouth" /> : <DrawnMouth s={s} e={e} p={p} />}
      </g>
    </g>
  );
}

/** Pixels in art-pixel units around (cx, cy). */
function Pixels({ cells, cx, cy, p, fill }: { cells: [number, number][]; cx: number; cy: number; p: number; fill: string }) {
  return (
    <g fill={fill} shapeRendering="crispEdges">
      {cells.map(([x, y]) => (
        <rect key={`${x},${y}`} x={f(cx + (x - 0.5) * p)} y={f(cy + (y - 0.5) * p)} width={f(p + 0.01)} height={f(p + 0.01)} />
      ))}
    </g>
  );
}

function DrawnEye({ e, cx, cy, w, p, ink, t }: { e: Expression; cx: number; cy: number; w: number; p: number; ink: string; t: number }) {
  const half = Math.max(2, Math.round(w / p / 2));
  const cells: [number, number][] = [];
  if (e === "sleepy") {
    for (let i = -half + 1; i <= half - 1; i++) cells.push([i, 0.5]);
    cells.push([-half, 0], [half, 0]);
    return <Pixels cells={cells} cx={cx} cy={cy} p={p} fill={ink} />;
  }
  if (e === "dizzy") {
    const ring: [number, number][] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0.2], [0, 0]];
    return (
      <g transform={`rotate(${f((t * 400) % 360)} ${f(cx)} ${f(cy)})`}>
        <Pixels cells={ring} cx={cx} cy={cy} p={p} fill={ink} />
      </g>
    );
  }
  // happy, joy, melt: closed smiling arcs
  for (let i = -half + 1; i <= half - 1; i++) cells.push([i, -0.5]);
  cells.push([-half, 0.5], [half, 0.5]);
  if (half > 2) cells.push([-half, 1.5], [half, 1.5]);
  return <Pixels cells={cells} cx={cx} cy={cy} p={p} fill={ink} />;
}

function DrawnMouth({ s, e, p }: { s: SpriteSheet; e: Expression; p: number }) {
  const m = s.parts.mouth;
  if (!m) return null;
  const cx = s.ox + (m.x + m.w / 2) * s.u;
  const cy = s.oy + (m.y + m.h / 2) * s.u;
  switch (e) {
    case "joy":
      return (
        <g>
          <Pixels cells={[[-1, 0], [0, 0], [1, 0], [-1, 1], [1, 1]]} cx={cx} cy={cy} p={p} fill={s.ink} />
          <Pixels cells={[[0, 1]]} cx={cx} cy={cy} p={p} fill={TONGUE} />
        </g>
      );
    case "surprised":
      return <Pixels cells={[[-0.5, 0], [0.5, 0], [-0.5, 1], [0.5, 1]]} cx={cx} cy={cy} p={p} fill={s.ink} />;
    case "sad":
      return <Pixels cells={[[-1.5, 1], [-0.5, 0], [0.5, 0], [1.5, 1]]} cx={cx} cy={cy} p={p} fill={s.ink} />;
    case "sleepy":
      return <Pixels cells={[[0, 0.5]]} cx={cx} cy={cy} p={p} fill={s.ink} />;
    case "dizzy":
      return <Pixels cells={[[-2, 0], [-1, 1], [0, 0], [1, 1], [2, 0]]} cx={cx} cy={cy} p={p} fill={s.ink} />;
    case "fierce":
      return <Pixels cells={[[-1.5, 0.5], [-0.5, 0.5], [0.5, 0.5], [1.5, 0.5], [-0.5, 1.5], [0.5, 1.5]]} cx={cx} cy={cy} p={p} fill={s.ink} />;
    default: // focused
      return <Pixels cells={[[-1, 0.5], [0, 0.5], [1, 0.5]]} cx={cx} cy={cy} p={p} fill={s.ink} />;
  }
}
