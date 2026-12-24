import type { CSSProperties, ReactElement } from "react";
import { KEY_SLOTS, READ_LINE_SECONDS, READ_PAGE_SECONDS, glassOffset, type Particle, type Pose } from "./engine";
import type { PetKind } from "./types";
import { effortProfile } from "./effort";
import { AuraLayer, FriendLayer, HandsLayer, WornLayer, hidesTuft, slotOf, type Slot } from "./Accessories";
import { reactionOf, triggerOf, MOTIONS, type Ctx } from "./items/motion";
import type { PetAction } from "./types";
import { LOOK_NAME, RIGS, lookFor, type ClassicLook, type PetLook } from "./sprites/looks";
import { SpritePet, anchorsOf } from "./sprites/SpritePet";

/**
 * A pet: sprite art cut into movable parts (see sprites/), plus the shared
 * props, particles and accessories. Drawn in pet units centred on x = 0;
 * feet rest on y = 8, the ground shadow sits just below.
 */

const C = {
  ink: "#1C2747",
  shadow: "#1C2747",
};

export interface SceneProps {
  pose: Pose;
  /** Equipped accessory ids (one per slot). */
  equipped?: readonly string[];
  /** Which pet to draw. Cloudy (Claude), Puff (Codex), Nova (Gemini), Mochi (Classic). */
  kind?: PetKind;
  /** Classic pet's look; used when kind is "mochi". Defaults to Vanilla Bun. */
  classic?: ClassicLook | string | null;
  /** Store try-on: play this item's reaction once, starting at pose time `since`. */
  reaction?: { id: string; since: number } | null;
  /** Unique prefix for gradient and clip ids. */
  uid: string;
  /** The action before the current one (for "on release" reactions). */
  prev: PetAction | null;
  /** Draw the ground shadow (default yes). */
  shadow?: boolean;
}

/** The part of the scene to frame, in pet units: [x, y, w, h]. */
export function frameOf({ kind = "cloudy", classic }: Pick<SceneProps, "kind" | "classic">, portrait: boolean): [number, number, number, number] {
  if (!portrait) return [-26, -30, 52, 46];
  const b = anchorsOf(lookFor(kind, classic)).box;
  const pw = Math.max(b.w, b.h) + 1.2;
  return [b.x + b.w / 2 - pw / 2, b.y + b.h / 2 - pw / 2, pw, pw];
}

/** What a screen reader says. */
export function petLabel({ kind = "cloudy", classic }: Pick<SceneProps, "kind" | "classic">, pose: Pose, title?: string): string {
  return `${title ?? LOOK_NAME[lookFor(kind, classic)]}, ${describe(pose)}`;
}

/**
 * Everything one frame shows, as SVG elements. Pure and free of hooks: the
 * canvas painter (stage/painter.ts) walks the same tree that React renders.
 */
export function PetScene({ pose, equipped = [], kind = "cloudy", classic, reaction = null, uid, prev: history, shadow = true }: SceneProps): ReactElement {
  const look = lookFor(kind, classic);
  const rig = RIGS[look];
  const anchors = anchorsOf(look);
  const wear: Partial<Record<Slot, string>> = {};
  for (const id of equipped) {
    const slot = slotOf(id);
    if (slot) wear[slot] = id;
  }
  // Swimmers never touch the ground: they hover and drift.
  const hover = rig.hover ? -2.2 + Math.sin(pose.time * 1.8) * 0.9 * (pose.reducedMotion ? 0.35 : 1) : 0;
  const lift = Math.max(0, -(pose.bob + hover));
  const shadowScale = Math.max(0.55, 1 - lift * 0.05);
  const typing = pose.typing;
  // Props that take the right paw (book, glass, paper plane) put held items away.
  const pawBusy =
    pose.action === "drink" ||
    (pose.action === "agent-work" && (pose.agentStatus === "reading" || pose.agentStatus === "searching" || pose.agentStatus === "delegating"));

  // Item motion: one shared trigger per frame, each item picks its own reaction.
  const triggers = triggerOf(pose.action, history, typing, pose.agentStatus);
  const dv = pose.action === "drag" ? Math.max(-1, Math.min(1, pose.dragVX / 800)) : 0;
  const status = pose.action === "agent-work" || pose.action === "needs-you" ? pose.agentStatus : null;
  const hour = new Date().getHours();
  const night = hour >= 19 || hour < 6;
  const ctxFor = (id: string | undefined): Ctx | null => {
    if (!id || pose.reducedMotion) return null;
    const select = reaction && reaction.id === id ? pose.time - reaction.since : null;
    return { t: pose.time, p: reactionOf(MOTIONS[id], triggers, pose.actionTime, select), dv, sleep: pose.action === "sleep", typing, status, held: pose.action === "drag", night };
  };
  const worn = (slot: "head" | "face" | "back", layer: "behind" | "mid" | "front") =>
    wear[slot] ? <WornLayer slot={slot} layer={layer} id={wear[slot]} look={look} a={anchors} ctx={ctxFor(wear[slot])} uid={uid} /> : undefined;
  // Held props rest beside the keyboard while typing.
  const paw = typing
    ? { x: anchors.hand.x + 1.6, y: anchors.hand.y + 1.2 }
    : { x: anchors.hand.x + (pose.arms[1] ?? 0) * 0.6, y: anchors.hand.y - (pose.arms[1] ?? 0) * 3.2 };

  return (
    <>
      <defs>
        <radialGradient id={`aura-${uid}`}>
          <stop offset="0%" stopColor={pose.auraColor} stopOpacity="0.9" />
          <stop offset="55%" stopColor={pose.auraColor} stopOpacity="0.35" />
          <stop offset="100%" stopColor={pose.auraColor} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Ground shadow */}
      {shadow && (
        <ellipse
          cx={0}
          cy={8.7}
          rx={10 * shadowScale}
          ry={1.6 * shadowScale}
          fill={C.shadow}
          opacity={0.16 * shadowScale}
        />
      )}

      <AuraLayer id={wear.aura} a={anchors} ctx={ctxFor(wear.aura)} uid={uid} pose={pose} front={false} />
      {wear.aura === "aura_moon" && !pose.reducedMotion && <Shadows look={look} pose={pose} y={pose.bob + hover} burst={ctxFor(wear.aura)?.p ?? null} />}

      <FriendLayer id={wear.friend} a={anchors} uid={uid} pose={pose.reducedMotion ? null : pose.friend} behind />

      {/* Effort aura */}
      {pose.auraStrength > 0.01 && (
        <circle
          className="cp-aura"
          cx={0}
          cy={-1 + pose.bob}
          r={17}
          fill={`url(#aura-${uid})`}
          opacity={pose.auraStrength}
        />
      )}

      <SpeedLines dir={pose.speedLines} color={pose.speedLines === "side" ? pose.auraColor : "#7FB6FF"} />


      <g transform={`translate(${pose.shakeX} ${pose.bob + hover})`}>
        <g transform={`rotate(${pose.tilt} 0 8) translate(0 8) scale(${pose.squashX} ${pose.squashY}) translate(0 -8)`}>
          {worn("back", "behind")}
          <SpritePet
            look={look}
            pose={pose}
            hide={hidesTuft(wear.head) ? rig.hatHides : undefined}
            hatLayer={worn("head", "mid")}
            faceLayer={worn("face", "front")}
            headLayer={worn("head", "front")}
          />
          {worn("back", "front")}
          {/* Drinking water, books and glasses take the paw from the held prop. */}
          {!pawBusy && <HandsLayer id={wear.hands} x={paw.x} y={paw.y} ctx={ctxFor(wear.hands)} uid={uid} look={look} />}

          {pose.sweat && (
            <path
              transform={`translate(${anchors.head.x + anchors.head.k * 8} ${anchors.head.y + 3})`}
              d="M 0 0 q 1 1.4 0 2.2 q -1 -0.8 0 -2.2 z"
              fill="#8FD3FF"
              stroke={C.ink}
              strokeWidth={0.4}
            />
          )}
        </g>

        {typing && <Keyboard pose={pose} />}
        {pose.action === "drink" && <Cup time={pose.time} />}
        <StatusProp pose={pose} uid={uid} />
      </g>

      <FriendLayer id={wear.friend} a={anchors} uid={uid} pose={pose.reducedMotion ? null : pose.friend} behind={false} />
      <AuraLayer id={wear.aura} a={anchors} ctx={ctxFor(wear.aura)} uid={uid} pose={pose} front />

      {pose.agentStatus === "needs-you" && <Bell angle={pose.bell} />}

      {pose.particles.map((p) => (
        <ParticleView key={p.id} p={p} />
      ))}
    </>
  );
}

/** Moonlight aura: the pet's shadows step out to either side, then slip back. */
function Shadows({ look, pose, y, burst }: { look: PetLook; pose: Pose; y: number; burst: number | null }) {
  const q = burst ?? ((pose.flow % 7) / 7) / 0.4;
  if (q <= 0 || q >= 1) return null;
  const out = Math.min(1, Math.sin(Math.PI * q) * 1.5);
  return (
    <>
      {[-1, 1].map((side) => (
        <g key={side} transform={`translate(${f3(side * 10.5 * out)} ${f3(y - 1.2 * out)})`} opacity={f3(0.5 * out)}>
          <SpritePet look={look} pose={pose} />
        </g>
      ))}
    </>
  );
}

// ------------------------------------------------------------------ props

/** Glass of water held up to the mouth while drinking. */
function Cup({ time }: { time: number }) {
  const sip = Math.sin(time * 6) * 4;
  return (
    <g transform={`translate(5.4 -0.6) rotate(${-28 + sip} 0 2)`}>
      <path d="M -1.6 -2.2 H 1.6 L 1.2 2.4 H -1.2 Z" fill="#E8F6FF" fillOpacity={0.85} stroke={C.ink} strokeWidth={0.45} strokeLinejoin="round" />
      <path d="M -1.35 -0.6 H 1.45 L 1.2 2.4 H -1.2 Z" fill="#7CC8FF" />
      <rect x={-1.1} y={-1.8} width={0.5} height={2.6} fill="#fff" opacity={0.7} />
    </g>
  );
}

/**
 * A little keyboard in front of the pet. Each key lights and sinks when a paw
 * strikes it: the left paw takes the left half, the right paw the right half,
 * and a thumb hits the space bar now and then.
 */
function Keyboard({ pose }: { pose: Pose }) {
  const pitch = 1.9;
  const x0 = -((KEY_SLOTS * pitch) / 2) + 0.15;
  return (
    <g>
      {/* tray with a darker front lip for depth */}
      <rect x={-10.3} y={7.7} width={20.6} height={3.3} rx={0.9} fill="#2A3558" stroke={C.ink} strokeWidth={0.5} />
      <rect x={-9.8} y={10.2} width={19.6} height={0.5} rx={0.25} fill="#1A2240" />
      {Array.from({ length: KEY_SLOTS }, (_, i) => (
        <Key key={i} x={x0 + i * pitch} y={8.25} w={1.6} glow={pose.keys[i] ?? 0} />
      ))}
      <Key x={-3.4} y={9.55} w={6.8} glow={pose.keys[KEY_SLOTS] ?? 0} short />
    </g>
  );
}

function Key({ x, y, w, glow, short = false }: { x: number; y: number; w: number; glow: number; short?: boolean }) {
  const h = short ? 0.6 : 1.05;
  const sink = glow * 0.28;
  return (
    <g transform={`translate(0 ${f3(sink)})`}>
      <rect x={x} y={y + 0.22} width={w} height={h} rx={0.28} fill="#9AA9CF" />
      <rect x={x} y={y} width={w} height={h} rx={0.28} fill="#EEF3FF" />
      {glow > 0.02 && <rect x={x} y={y} width={w} height={h} rx={0.28} fill={KEY_GLOW} opacity={f3(glow)} />}
    </g>
  );
}

const KEY_GLOW = "#7DB8FF";
const f3 = (n: number) => Math.round(n * 1000) / 1000;

function StatusProp({ pose, uid }: { pose: Pose; uid: string }) {
  if (pose.action !== "agent-work") return null;
  switch (pose.agentStatus) {
    case "thinking":
      return <ThoughtCloud pose={pose} />;
    case "reading":
      return <Book pose={pose} />;
    case "searching":
      return <Magnifier pose={pose} uid={uid} />;
    case "delegating":
      return <PaperPlane pose={pose} />;
    case "compacting":
      return <PaperStack pose={pose} />;
    case "running":
    case "writing":
      return <Monitor pose={pose} uid={uid} />;
    default:
      return null;
  }
}

/** Thought bubbles rising from the head into a cloud with a slow ellipsis. */
function ThoughtCloud({ pose }: { pose: Pose }) {
  const tempo = effortProfile(pose.effort).tempo;
  const t = pose.time;
  const st = pose.statusTime;
  const float = Math.sin(t * 1.4) * 0.5;
  // Bubbles appear one by one when thinking starts, then breathe.
  const pop = (i: number) => Math.min(1, Math.max(0, (st - i * 0.18) / 0.25));
  const lobes: [number, number, number][] = [
    [-3, 0.7, 2.2],
    [0, -0.9, 2.8],
    [3.1, 0.4, 2.3],
    [1.3, 1.7, 2],
    [-1.4, 1.8, 1.9],
  ];
  return (
    <g>
      <circle cx={7.4} cy={-11.6 + float * 0.4} r={0.55 * pop(0)} fill="#fff" stroke={C.ink} strokeWidth={0.35} />
      <circle cx={9.3} cy={-14 + float * 0.6} r={0.9 * pop(1)} fill="#fff" stroke={C.ink} strokeWidth={0.35} />
      <g transform={`translate(13.4 ${-19.2 + float}) scale(${f3(pop(2))})`}>
        {/* outline pass, then fill pass, so the lobes read as one cloud */}
        {lobes.map(([x, y, r], i) => (
          <circle key={`o${i}`} cx={x} cy={y} r={r + 0.4} fill={C.ink} />
        ))}
        {lobes.map(([x, y, r], i) => (
          <circle key={`f${i}`} cx={x} cy={y} r={r} fill="#fff" />
        ))}
        {[0, 1, 2].map((i) => {
          const wave = Math.max(0, Math.sin(t * 4.2 * tempo - i * 0.9));
          return <circle key={i} cx={-1.8 + i * 1.8} cy={0.5 - wave * 0.5} r={0.5} fill={C.ink} opacity={f3(0.3 + 0.7 * wave)} />;
        })}
      </g>
    </g>
  );
}

/** An open hardback held in both paws; a page turns every few seconds. */
function Book({ pose }: { pose: Pose }) {
  const st = pose.statusTime;
  const sway = Math.sin(pose.time * 1.5) * 0.15;
  const line = Math.floor(st / READ_LINE_SECONDS) % 4;
  const turn = (st % READ_PAGE_SECONDS) / READ_PAGE_SECONDS;
  const flipping = turn > 0.88;
  const q = flipping ? (turn - 0.88) / 0.12 : 0;
  const flipX = Math.cos(q * Math.PI); // 1 → -1 as the page crosses the spine
  const left = "M -7.1 2.3 Q -3.6 1.3 0 2.1 V 7 Q -3.6 6.3 -7.1 7 Z";
  const right = "M 7.1 2.3 Q 3.6 1.3 0 2.1 V 7 Q 3.6 6.3 7.1 7 Z";
  const text = (side: -1 | 1) =>
    [0, 1, 2, 3].map((i) => {
      const len = [5.2, 4.6, 5, 3.4][(i + (side > 0 ? 1 : 0)) % 4]!;
      const x = side < 0 ? -6.5 : 0.9;
      const active = side < 0 && i === line;
      return <rect key={i} x={x} y={3.05 + i * 0.9} width={len} height={0.32} rx={0.16} fill={C.ink} opacity={active ? 0.55 : 0.22} />;
    });
  return (
    <g transform={`translate(0 ${f3(2.2 + sway)}) scale(0.92)`}>
      {/* hard cover peeking out around the pages */}
      <path d="M -7.9 1.9 Q -3.8 0.9 0 1.7 Q 3.8 0.9 7.9 1.9 V 7.7 Q 3.8 7.1 0 7.6 Q -3.8 7.1 -7.9 7.7 Z" fill="#8A3B2E" stroke={C.ink} strokeWidth={0.5} strokeLinejoin="round" />
      {/* page block edges */}
      <path d="M -7.3 7 Q -3.6 6.4 0 7.25 Q 3.6 6.4 7.3 7 V 7.35 Q 3.6 6.8 0 7.55 Q -3.6 6.8 -7.3 7.35 Z" fill="#E6D6B8" />
      <path d={left} fill="#FFF8EA" stroke={C.ink} strokeWidth={0.32} strokeLinejoin="round" />
      <path d={right} fill="#FFF8EA" stroke={C.ink} strokeWidth={0.32} strokeLinejoin="round" />
      {text(-1)}
      {text(1)}
      {/* gutter shadow */}
      <rect x={-0.55} y={2.1} width={1.1} height={4.9} fill={C.ink} opacity={0.12} />
      {/* ribbon bookmark */}
      <path d="M 0.5 7.2 V 8.9 L 0.85 8.55 L 1.2 8.9 V 7.2 Z" fill="#D94F4F" stroke={C.ink} strokeWidth={0.2} />
      {flipping && (
        <g transform={`scale(${f3(flipX)} 1)`}>
          <path d={right} fill={flipX > 0 ? "#FFF8EA" : "#F1E6CF"} stroke={C.ink} strokeWidth={0.32} strokeLinejoin="round" />
        </g>
      )}
    </g>
  );
}

/** A brass magnifying glass sweeping around, catching the light as it moves. */
function Magnifier({ pose, uid }: { pose: Pose; uid: string }) {
  const g = glassOffset(pose.statusTime);
  const cx = 12 + g.x;
  const cy = -4.5 + g.y;
  const glint = 0.55 + 0.45 * Math.sin(pose.statusTime * 2.5);
  return (
    <g transform={`translate(${f3(cx)} ${f3(cy)})`}>
      <defs>
        <radialGradient id={`lens-${uid}`} cx="0.38" cy="0.35" r="0.75">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.85" />
          <stop offset="55%" stopColor="#CFE8FF" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#8EC5F5" stopOpacity="0.35" />
        </radialGradient>
      </defs>
      {/* handle: brass collar, then a wooden grip */}
      <g transform="rotate(45)">
        <rect x={-0.55} y={3.1} width={1.1} height={1.1} rx={0.2} fill="#C9A24A" stroke={C.ink} strokeWidth={0.3} />
        <rect x={-0.7} y={4.1} width={1.4} height={3.6} rx={0.6} fill="#8B5A2B" stroke={C.ink} strokeWidth={0.35} />
        <rect x={-0.35} y={4.5} width={0.35} height={2.8} rx={0.17} fill="#B07A45" />
      </g>
      {/* lens with a magnified scrap of text behind the glass */}
      <circle r={3.1} fill={`url(#lens-${uid})`} />
      <rect x={-1.9} y={-0.7} width={3.2} height={0.5} rx={0.25} fill={C.ink} opacity={0.3} />
      <rect x={-1.9} y={0.4} width={2.2} height={0.5} rx={0.25} fill={C.ink} opacity={0.3} />
      <circle r={3.1} fill="none" stroke={C.ink} strokeWidth={1.15} />
      <circle r={3.1} fill="none" stroke="#D9B45A" strokeWidth={0.6} />
      <path d="M -2 -1.2 A 2.3 2.3 0 0 1 -0.9 -2.1" fill="none" stroke="#fff" strokeWidth={0.45} strokeLinecap="round" opacity={f3(glint)} />
    </g>
  );
}

/** A little desk monitor: a terminal while running, an editor while writing. */
function Monitor({ pose, uid }: { pose: Pose; uid: string }) {
  const W = 13;
  const H = 9.6;
  const running = pose.agentStatus === "running";
  const blink = (pose.time * 1.8) % 1 < 0.6;
  return (
    <g transform="translate(9.2 -22.2)">
      <defs>
        <clipPath id={`scr-${uid}`}>
          <rect x={0.9} y={0.9} width={W - 1.8} height={H - 2.2} rx={0.8} />
        </clipPath>
        <linearGradient id={`glass-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* stand */}
      <path d={`M ${W / 2 - 0.9} ${H - 0.2} h 1.8 l 0.5 1.4 h -2.8 Z`} fill="#2E3656" stroke={C.ink} strokeWidth={0.4} strokeLinejoin="round" />
      <rect x={W / 2 - 2.8} y={H + 1.1} width={5.6} height={0.7} rx={0.35} fill="#3A4366" stroke={C.ink} strokeWidth={0.35} />
      {/* bezel */}
      <rect x={0} y={0} width={W} height={H} rx={1.5} fill="#3A4366" stroke={C.ink} strokeWidth={0.6} />
      <rect x={0.5} y={0.35} width={W - 1} height={0.35} rx={0.17} fill="#56608A" />
      <rect x={0.9} y={0.9} width={W - 1.8} height={H - 2.2} rx={0.8} fill="#0D1326" />
      <g clipPath={`url(#scr-${uid})`}>{running ? <TerminalScreen pose={pose} blink={blink} /> : <EditorScreen pose={pose} blink={blink} />}</g>
      <rect x={0.9} y={0.9} width={W - 1.8} height={(H - 2.2) / 2} rx={0.8} fill={`url(#glass-${uid})`} />
      {/* power light: amber while a command runs, blue while writing */}
      <rect x={W - 2.2} y={H - 0.95} width={1.1} height={0.38} rx={0.19} fill={running ? "#FFB547" : "#6FB3FF"} opacity={running && !blink ? 0.5 : 1} />
    </g>
  );
}

/** Deterministic 0..1 noise so each line keeps its length frame to frame. */
const noise = (k: number) => {
  const x = Math.sin(k * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

function TerminalScreen({ pose, blink }: { pose: Pose; blink: boolean }) {
  const st = pose.statusTime;
  const typed = Math.min(1, st / 1.1);
  const rate = 2 + effortProfile(pose.effort).intensity * 4; // output lines per second
  const out = Math.max(0, st - 1.1) * rate; // output lines printed so far (fractional)
  const shown = Math.floor(out);
  // Row 0 is the command; output fills rows below and the whole log scrolls
  // up smoothly once it reaches the bottom of the screen.
  const ROW = 0.95;
  const VISIBLE = 6;
  const scroll = Math.max(0, out - (VISIBLE - 1)) * ROW;
  const rowY = (row: number) => 2.1 + row * ROW - scroll;
  const lines = [];
  for (let k = Math.max(0, shown - VISIBLE); k < shown; k++) {
    const y = rowY(k + 1);
    if (y < 0.5 || y > 8.2) continue;
    const ok = k % 7 === 6;
    const warn = k % 11 === 10;
    lines.push(
      <rect key={k} x={1.6} y={f3(y - 0.21)} width={f3(2 + noise(k) * 7)} height={0.42} rx={0.21} fill={ok ? "#7EE787" : warn ? "#F2CC60" : "#8B98B8"} opacity={0.9} />,
    );
  }
  const cmdY = rowY(0);
  const spin = Math.floor(pose.time * 10) % 4;
  return (
    <g>
      {cmdY > 0.5 && (
        <g>
          <path d={`M 1.6 ${f3(cmdY - 0.5)} l 0.7 0.5 l -0.7 0.5`} fill="none" stroke="#7EE787" strokeWidth={0.32} strokeLinecap="round" strokeLinejoin="round" />
          <rect x={2.8} y={f3(cmdY - 0.21)} width={f3(0.1 + typed * 5.5)} height={0.42} rx={0.21} fill="#E6EDF3" />
          {typed < 1 && blink && <rect x={f3(3.1 + typed * 5.5)} y={f3(cmdY - 0.4)} width={0.45} height={0.8} fill="#E6EDF3" />}
        </g>
      )}
      {lines}
      {typed >= 1 && (
        <g transform={`translate(10.6 7.6) rotate(${spin * 45})`}>
          <rect x={-0.1} y={-0.45} width={0.2} height={0.9} rx={0.1} fill="#7EE787" />
        </g>
      )}
    </g>
  );
}

const SYNTAX = ["#C792EA", "#82AAFF", "#C3E88D", "#E6EDF3", "#F78C6C"];
const LINE_KEYS = 28;

function EditorScreen({ pose, blink }: { pose: Pose; blink: boolean }) {
  const cur = Math.floor(pose.strikes / LINE_KEYS);
  const progress = (pose.strikes % LINE_KEYS) / LINE_KEYS;
  const rows = [];
  const top = Math.max(0, cur - 5);
  let cursorX = 0;
  let cursorY = 0;
  for (let k = top; k <= cur; k++) {
    const row = k - top;
    const y = 1.55 + row * 1.05;
    const indent = Math.floor(noise(k + 3) * 3) * 0.8;
    const full = 3.5 + noise(k) * 5;
    const len = k === cur ? full * progress : full;
    // Split the line into two or three tokens of different colours.
    const cut1 = full * (0.25 + noise(k + 7) * 0.2);
    const cut2 = full * (0.6 + noise(k + 9) * 0.2);
    const segs: [number, number][] = [
      [0, cut1],
      [cut1 + 0.35, cut2],
      [cut2 + 0.35, full],
    ];
    rows.push(
      <g key={k}>
        <rect x={1.35} y={y} width={0.5} height={0.42} rx={0.1} fill="#3B4670" />
        {segs.map(([a, b], i) => {
          const w = Math.min(b, len) - a;
          if (w <= 0) return null;
          return <rect key={i} x={f3(2.4 + indent + a)} y={y} width={f3(w)} height={0.42} rx={0.21} fill={SYNTAX[(k + i * 2) % SYNTAX.length]} />;
        })}
      </g>,
    );
    if (k === cur) {
      cursorX = 2.4 + indent + len + 0.15;
      cursorY = y - 0.2;
    }
  }
  return (
    <g>
      {rows}
      {blink && <rect x={f3(cursorX)} y={f3(cursorY)} width={0.4} height={0.85} fill="#E6EDF3" />}
    </g>
  );
}

/** Hands work to a helper: paper planes fly off toward the corner. */
function PaperPlane({ pose }: { pose: Pose }) {
  // Synced with the right paw's throw in the engine (peaks at statusTime * 3 = π/2).
  const phase = (pose.statusTime * 3 - Math.PI / 2) / (Math.PI * 2);
  const p = phase - Math.floor(phase);
  const x = 11 + p * 13;
  const y = -2 - p * 15 - Math.sin(p * Math.PI) * 3;
  const fade = p > 0.75 ? 1 - (p - 0.75) / 0.25 : Math.min(1, p * 8);
  return (
    <g transform={`translate(${f3(x)} ${f3(y)}) rotate(-28)`} opacity={f3(fade)}>
      <path d="M -1.8 0.5 L 2 -0.7 L -0.6 1.4 Z" fill="#FFFFFF" stroke={C.ink} strokeWidth={0.3} strokeLinejoin="round" />
      <path d="M -0.6 1.4 L -0.9 0.6 L 2 -0.7" fill="#DCE6F7" stroke={C.ink} strokeWidth={0.25} strokeLinejoin="round" />
    </g>
  );
}

/** Context compaction: a stack of pages pressed into a thinner one. */
function PaperStack({ pose }: { pose: Pose }) {
  const squeeze = 0.5 + 0.5 * Math.cos(pose.time * 4);
  const gap = 0.95 + squeeze * 0.8;
  return (
    <g transform="translate(12 -12)">
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={-3} y={f3(-i * gap)} width={6} height={0.75} rx={0.3} fill="#FFF8EA" stroke={C.ink} strokeWidth={0.3} />
      ))}
      <path
        d={`M -1.6 ${f3(-3 * gap - 2.2)} l 1.6 1.1 l 1.6 -1.1`}
        fill="none"
        stroke={C.ink}
        strokeWidth={0.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.6}
      />
    </g>
  );
}

function SpeedLines({ dir, color }: { dir: Pose["speedLines"]; color: string }) {
  if (dir === "none") return null;
  if (dir === "side") {
    return (
      <g className="cp-speed-side" stroke={color} strokeWidth={0.7} strokeLinecap="round" opacity={0.7}>
        <line x1={-24} y1={-6} x2={-15} y2={-6} />
        <line x1={-22} y1={0} x2={-14} y2={0} />
        <line x1={-24} y1={5} x2={-16} y2={5} />
      </g>
    );
  }
  return (
    <g className={dir === "up" ? "cp-speed-up" : "cp-speed-down"} stroke={color} strokeWidth={0.8} strokeLinecap="round">
      <line x1={-13} y1={-8} x2={-13} y2={-2} />
      <line x1={-15} y1={-3} x2={-15} y2={4} />
      <line x1={13} y1={-7} x2={13} y2={-1} />
      <line x1={15} y1={-2} x2={15} y2={5} />
    </g>
  );
}

function Bell({ angle }: { angle: number }) {
  return (
    <g transform={`translate(-14 -16) rotate(${angle} 0 -2.6)`}>
      <path d="M -2.6 1.8 Q -2.6 -2.4 0 -2.4 Q 2.6 -2.4 2.6 1.8 L 3.2 2.6 H -3.2 Z" fill="#FFC857" stroke={C.ink} strokeWidth={0.6} strokeLinejoin="round" />
      <circle cx={0} cy={3.2} r={0.7} fill={C.ink} />
      <rect x={-0.4} y={-3.4} width={0.8} height={1} fill={C.ink} />
    </g>
  );
}

// -------------------------------------------------------------- particles

function ParticleView({ p }: { p: Particle }) {
  const style = {
    "--life": `${p.life}s`,
    "--hue": `${p.hue ?? 0}`,
    "--born": p.born,
  } as CSSProperties;
  const t = `translate(${p.x} ${p.y})`;
  switch (p.kind) {
    case "heart":
      return (
        <g transform={t}>
          <path className="cp-p cp-heart" style={style} d="M 0 1.6 L -1.8 -0.2 V -1 H -1 V -1.6 H -0.2 V -1 H 0.2 V -1.6 H 1 V -1 H 1.8 V -0.2 Z" fill="#FF6F91" stroke={C.ink} strokeWidth={0.35} />
        </g>
      );
    case "sparkle":
      return (
        <g transform={t}>
          <path className="cp-p cp-sparkle" style={style} d="M 0 -1.6 L 0.4 -0.4 L 1.6 0 L 0.4 0.4 L 0 1.6 L -0.4 0.4 L -1.6 0 L -0.4 -0.4 Z" fill="#FFD66B" stroke={C.ink} strokeWidth={0.25} />
        </g>
      );
    case "zzz":
      return (
        <g transform={t}>
          <path className="cp-p cp-zzz" style={style} d="M -1 -1 H 1 L -1 1 H 1" fill="none" stroke={C.ink} strokeWidth={0.5} strokeLinejoin="round" />
        </g>
      );
    case "confetti":
      return (
        <g transform={t}>
          <rect className="cp-p cp-confetti" style={style} x={-0.5} y={-0.5} width={1} height={1.4} fill={`hsl(${p.hue ?? 0} 85% 62%)`} />
        </g>
      );
    case "sweat":
      return (
        <g transform={t}>
          <path className="cp-p cp-sweat" style={style} d="M 0 -1 q 0.9 1.2 0 1.9 q -0.9 -0.7 0 -1.9 z" fill="#8FD3FF" stroke={C.ink} strokeWidth={0.3} />
        </g>
      );
    case "xp":
      return (
        <g transform={t}>
          <text
            className="cp-p cp-xp"
            style={style}
            textAnchor="middle"
            fontSize={3.4}
            fontWeight={800}
            fill="#F59E0B"
            stroke="#fff"
            strokeWidth={0.7}
            paintOrder="stroke"
          >
            {p.label}
          </text>
        </g>
      );
    case "dust":
      return (
        <g transform={t}>
          <circle className="cp-p cp-dust" style={style} r={1.2} fill="#C9D6EE" />
        </g>
      );
    default:
      return null;
  }
}

function describe(pose: Pose): string {
  switch (pose.action) {
    case "needs-you":
      return "needs your attention";
    case "done":
      return "finished the task";
    case "agent-work":
      return `${STATUS_WORDS[pose.agentStatus] ?? pose.agentStatus} at ${effortProfile(pose.effort).label.toLowerCase()} effort`;
    case "sleep":
      return "sleeping";
    case "drink":
      return "drinking water";
    case "stretch":
      return "stretching";
    case "cheer":
      return "cheering";
    default:
      return pose.action;
  }
}

const STATUS_WORDS: Partial<Record<Pose["agentStatus"], string>> = {
  thinking: "thinking",
  reading: "reading files",
  searching: "searching",
  running: "running a command",
  writing: "writing code",
  delegating: "handing work to a helper",
  compacting: "tidying its memory",
};
