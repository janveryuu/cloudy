import type { ReactNode } from "react";
import { ITEM_ART } from "../art";
import { SparkMark, fxTransform } from "../ItemSprite";
import type { Fx } from "../motion";
import { Crop } from "../../stage/painter";
import type { FriendPose } from "./brain";
import { MOVES, type Moves } from "./moves";
import { FRIEND_ART } from "./parts";
import type { FriendPart } from "./types";

const f3 = (n: number) => Math.round(n * 1000) / 1000;
const INK = "#2B0F22";

/** How far the eyes slide, pet units. */
const GAZE = 0.16;

/** A friend drawn from its parts, at (x, y) pet units, in the given pose, with a shadow on the ground. */
export function Friend({ id, x, y, w, pose, shade = 0, ground = 0, room = 1 }: { id: string; x: number; y: number; w: number; pose: FriendPose; shade?: number; ground?: number; /** Under 1 its jumps and loops travel less, to stay on a small card. */ room?: number }) {
  const art = ITEM_ART[id];
  const parts = FRIEND_ART[id];
  if (!art || !parts) return null;
  const h = w * art.aspect;
  const [L, T] = [x - art.pivot[0] * w, y - art.pivot[1] * h];
  const P = (u: number, v: number): [number, number] => [L + u * w, T + v * h];
  const m: Moves = { ...MOVES[id]?.(pose) };
  if (room !== 1 && m.root) m.root = { ...m.root, x: (m.root.x ?? 0) * room, y: (m.root.y ?? 0) * room };
  const byName = new Map(parts.parts.map((p) => [p.n, p]));
  const move = (p: FriendPart, fx: Fx | undefined) => fxTransform(fx, ...P(p.p[0], p.p[1]));

  const chain = (p: FriendPart, inner: ReactNode): ReactNode => {
    let out = inner;
    for (let q: FriendPart | undefined = p; q; q = q.on ? byName.get(q.on) : undefined) {
      const tr = move(q, m.parts?.[q.n]);
      if (tr) out = <g transform={tr}>{out}</g>;
    }
    return out;
  };

  const picture = (p: FriendPart, k: number) => {
    if ((p.n === "back") !== !!m.turned && (p.n === "back" || p.n === "head")) return null;
    const eye = p.n.startsWith("eye");
    if (eye && m.turned) return null;
    const [bx, by] = P(p.b[0], p.b[1]);
    const [bw, bh] = [p.b[2] * w, p.b[3] * h];
    if (eye) return <g key={k}>{chain(p, <Eye href={parts.src} s={p.s} x={bx} y={by} w={bw} h={bh} pose={pose} glow={id === "robot"} />)}</g>;
    // The turned head sits on the head's own joint.
    const host = p.n === "back" ? byName.get("head")! : p;
    return <g key={k}>{chain(host, <Crop href={parts.src} s={p.s} x={bx} y={by} width={bw} height={bh} bend={m.bends?.[p.n]} />)}</g>;
  };

  const [px, py] = P(...(m.pivot ?? [art.pivot[0], art.pivot[1]]));
  return (
    <g transform={pose.face === 1 ? undefined : `translate(${f3(x)} 0) scale(${f3(pose.face)} 1) translate(${f3(-x)} 0)`}>
      {shade > 0 && <ellipse cx={f3(x + (m.root?.x ?? 0))} cy={ground} rx={f3(w * 0.33 * Math.max(0.55, 1 + (m.root?.y ?? 0) * 0.05))} ry={0.55} fill="#1C2747" opacity={shade} />}
      <g transform={fxTransform(m.root, px, py)}>
        {m.beam && m.beam.o > 0.01 && <Beam at={P(m.beam.u, m.beam.v)} turn={m.beam.turn} o={m.beam.o} front={false} />}
        {m.sparks?.map((s, i) => (s.kind === "glow" ? <SparkMark key={i} s={s} at={P(s.u, s.v)} k={1} /> : null))}
        {parts.parts.map(picture)}
        {m.beam && m.beam.o > 0.01 && <Beam at={P(m.beam.u, m.beam.v)} turn={m.beam.turn} o={m.beam.o} front />}
        {m.tongue && <Tongue at={P(m.tongue.u, m.tongue.v)} to={m.tongue.to} fly={m.tongue.fly} t={pose.t} />}
        {m.sparks?.map((s, i) => (s.kind === "glow" ? null : <SparkMark key={i} s={s} at={P(s.u, s.v)} k={1} />))}
      </g>
    </g>
  );
}

/** Open, blinking, smiling or asleep. */
function Eye({ href, s, x, y, w, h, pose, glow }: { href: string; s: FriendPart["s"]; x: number; y: number; w: number; h: number; pose: FriendPose; glow: boolean }) {
  const [cx, cy] = [x + w / 2 + pose.lookX * GAZE, y + h / 2 + pose.lookY * GAZE];
  const ink = glow ? "#7BE8AE" : INK;
  const thick = f3(Math.min(0.34, w * 0.3));
  if (pose.happy > 0.5 || pose.eye < 0.16) {
    // A smile curves up, a sleeping lid curves down.
    const [r, bow] = [w * 0.46, h * (pose.happy > 0.5 ? -0.3 : 0.22)];
    return <path d={`M ${f3(cx - r)} ${f3(cy - bow / 2)} Q ${f3(cx)} ${f3(cy + bow * 1.5)} ${f3(cx + r)} ${f3(cy - bow / 2)}`} fill="none" stroke={ink} strokeWidth={thick} strokeLinecap="round" />;
  }
  const open = Math.min(1, pose.eye);
  return <Crop href={href} s={s} x={cx - w / 2} y={cy - (h * open) / 2} width={w} height={h * open} />;
}

function Tongue({ at: [x, y], to, fly, t }: { at: [number, number]; to: [number, number]; fly: [number, number] | null; t: number }) {
  const out = Math.hypot(to[0], to[1]) > 0.3;
  return (
    <>
      {out && <path d={`M ${f3(x)} ${f3(y)} L ${f3(x + to[0])} ${f3(y + to[1])}`} stroke={INK} strokeWidth={0.95} strokeLinecap="round" fill="none" />}
      {out && <path d={`M ${f3(x)} ${f3(y)} L ${f3(x + to[0])} ${f3(y + to[1])}`} stroke="#FF7F9E" strokeWidth={0.55} strokeLinecap="round" fill="none" />}
      {fly && (
        <g transform={`translate(${f3(x + fly[0])} ${f3(y + fly[1])})`}>
          <ellipse cx={-0.45} cy={-0.35} rx={0.5} ry={0.25 + 0.15 * Math.abs(Math.sin(t * 40))} fill="#C9DAF2" stroke={INK} strokeWidth={0.12} />
          <ellipse cx={0.45} cy={-0.35} rx={0.5} ry={0.25 + 0.15 * Math.abs(Math.sin(t * 40))} fill="#C9DAF2" stroke={INK} strokeWidth={0.12} />
          <rect x={-0.35} y={-0.3} width={0.7} height={0.65} fill={INK} />
        </g>
      )}
    </>
  );
}

/** The lamp turns: its beam swings past on the near side, then the far side. */
function Beam({ at: [x, y], turn, o, front }: { at: [number, number]; turn: number; o: number; front: boolean }) {
  const a = (turn * Math.PI) / 180;
  if (Math.sin(a) > 0 !== front) return null;
  const reach = Math.cos(a) * 15;
  const wide = 1.4 + 2.4 * Math.abs(Math.sin(a));
  const strength = o * (0.14 + 0.16 * Math.abs(Math.cos(a)));
  // Three lengths over each other: bright at the lamp, thin at the end.
  return (
    <>
      {[1, 0.74, 0.46].map((k) => (
        <path key={k} d={`M ${f3(x)} ${f3(y - 0.5)} L ${f3(x + reach * k)} ${f3(y - wide * k)} V ${f3(y + wide * k)} L ${f3(x)} ${f3(y + 0.5)} Z`} fill={k > 0.5 ? "#FFE48A" : "#FFF7D6"} opacity={f3(strength)} />
      ))}
    </>
  );
}
