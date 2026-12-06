import { memo, useId, useRef, type CSSProperties } from "react";
import type { Particle, Pose } from "./engine";
import type { PetKind } from "./types";
import { effortProfile } from "./effort";
import { AuraLayer, FriendLayer, HandsLayer, WornLayer, hidesTuft, slotOf, type Slot } from "./Accessories";
import { reactionOf, triggerOf, MOTIONS, type Ctx } from "./items/motion";
import type { PetAction } from "./types";
import { LOOK_NAME, RIGS, lookFor, type ClassicLook } from "./sprites/looks";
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

export interface CloudyPetProps {
  pose: Pose;
  size?: number;
  className?: string;
  title?: string;
  /** Tight framing around the body, for avatars and icons. */
  portrait?: boolean;
  /** Equipped accessory ids (one per slot). */
  equipped?: readonly string[];
  /** Which pet to draw. Cloudy (Claude), Puff (Codex), Nova (Gemini), Mochi (Classic). */
  kind?: PetKind;
  /** Classic pet's look; used when kind is "mochi". Defaults to Vanilla Bun. */
  classic?: ClassicLook | string | null;
  /** Store try-on: play this item's reaction once, starting at pose time `since`. */
  reaction?: { id: string; since: number } | null;
}

export const CloudyPet = memo(function CloudyPet({
  pose,
  size = 192,
  className,
  title,
  portrait = false,
  equipped = [],
  kind = "cloudy",
  classic,
  reaction = null,
}: CloudyPetProps) {
  const look = lookFor(kind, classic);
  const rig = RIGS[look];
  const anchors = anchorsOf(look);
  const wear: Partial<Record<Slot, string>> = {};
  for (const id of equipped) {
    const slot = slotOf(id);
    if (slot) wear[slot] = id;
  }
  const uid = useId().replace(/:/g, "");
  const history = useActionHistory(pose.action);
  // Swimmers never touch the ground: they hover and drift.
  const hover = rig.hover ? -2.2 + Math.sin(pose.time * 1.8) * 0.9 * (pose.reducedMotion ? 0.35 : 1) : 0;
  const lift = Math.max(0, -(pose.bob + hover));
  const shadowScale = Math.max(0.55, 1 - lift * 0.05);
  const typing =
    pose.action === "type" ||
    (pose.action === "agent-work" && pose.agentStatus === "writing");

  // Item motion: one shared trigger per frame, each item picks its own reaction.
  const triggers = triggerOf(pose.action, history, typing);
  const dv = pose.action === "drag" ? Math.max(-1, Math.min(1, pose.dragVX / 800)) : 0;
  const ctxFor = (id: string | undefined): Ctx | null => {
    if (!id || pose.reducedMotion) return null;
    const select = reaction && reaction.id === id ? pose.time - reaction.since : null;
    return { t: pose.time, p: reactionOf(MOTIONS[id], triggers, pose.actionTime, select), dv, sleep: pose.action === "sleep", typing };
  };
  // Held props rest beside the keyboard while typing.
  const paw = typing
    ? { x: anchors.hand.x + 1.6, y: anchors.hand.y + 1.2 }
    : { x: anchors.hand.x + (pose.arms[1] ?? 0) * 0.6, y: anchors.hand.y - (pose.arms[1] ?? 0) * 3.2 };

  const b = anchors.box;
  const pad = 0.6;
  const pw = Math.max(b.w, b.h) + pad * 2;
  const portraitBox = `${b.x + b.w / 2 - pw / 2} ${b.y + b.h / 2 - pw / 2} ${pw} ${pw}`;
  return (
    <svg
      viewBox={portrait ? portraitBox : "-26 -30 52 46"}
      width={size}
      height={portrait ? size : (size * 46) / 52}
      className={className}
      role="img"
      aria-label={`${title ?? LOOK_NAME[look]}, ${describe(pose)}`}
      style={{ overflow: "visible" }}
    >
      <defs>
        <radialGradient id={`aura-${uid}`}>
          <stop offset="0%" stopColor={pose.auraColor} stopOpacity="0.9" />
          <stop offset="55%" stopColor={pose.auraColor} stopOpacity="0.35" />
          <stop offset="100%" stopColor={pose.auraColor} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Ground shadow */}
      <ellipse
        cx={0}
        cy={8.7}
        rx={10 * shadowScale}
        ry={1.6 * shadowScale}
        fill={C.shadow}
        opacity={0.16 * shadowScale}
      />

      <AuraLayer id={wear.aura} a={anchors} ctx={ctxFor(wear.aura)} uid={uid} lift={pose.bob + hover} />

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

      {/* Orbs behind the body (back half of the orbit) */}
      <Orbs pose={pose} front={false} />

      <g transform={`translate(${pose.shakeX} ${pose.bob + hover})`}>
        <g transform={`rotate(${pose.tilt} 0 8) translate(0 8) scale(${pose.squashX} ${pose.squashY}) translate(0 -8)`}>
          <WornLayer slot="back" id={wear.back} a={anchors} ctx={ctxFor(wear.back)} uid={uid} />
          <SpritePet
            look={look}
            pose={pose}
            hide={hidesTuft(wear.head) ? rig.hatHides : undefined}
            faceLayer={wear.face ? <WornLayer slot="face" id={wear.face} a={anchors} ctx={ctxFor(wear.face)} uid={uid} /> : undefined}
            headLayer={wear.head ? <WornLayer slot="head" id={wear.head} a={anchors} ctx={ctxFor(wear.head)} uid={uid} /> : undefined}
          />
          {/* Drinking water takes the paw from the held prop. */}
          {pose.action !== "drink" && <HandsLayer id={wear.hands} x={paw.x} y={paw.y} ctx={ctxFor(wear.hands)} uid={uid} />}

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
        <StatusProp pose={pose} accent={pose.auraColor} />
      </g>

      <FriendLayer id={wear.friend} a={anchors} ctx={ctxFor(wear.friend)} uid={uid} lag={pose.reducedMotion ? 0 : -dv * 1.5} />
      <Orbs pose={pose} front />

      {pose.agentStatus === "needs-you" && <Bell angle={pose.bell} />}

      {pose.particles.map((p) => (
        <ParticleView key={p.id} p={p} />
      ))}
    </svg>
  );
});

/** The action before the current one (for "on release" reactions). */
function useActionHistory(action: PetAction): PetAction | null {
  const ref = useRef<{ now: PetAction; prev: PetAction | null }>({ now: action, prev: null });
  if (ref.current.now !== action) ref.current = { now: action, prev: ref.current.now };
  return ref.current.prev;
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

function Keyboard({ pose }: { pose: Pose }) {
  const keys = [-7.5, -4.5, -1.5, 1.5, 4.5];
  return (
    <g>
      <rect x={-9.5} y={8} width={19} height={2.4} rx={0.6} fill="#2A3558" stroke={C.ink} strokeWidth={0.5} />
      {keys.map((x, i) => {
        const pressed = (pose.legs[i % 4] ?? 0) > 0.35;
        return (
          <rect
            key={x}
            x={x}
            y={pressed ? 8.6 : 8.4}
            width={2.6}
            height={1.3}
            rx={0.3}
            fill={pressed ? pose.auraColor : "#E9F1FF"}
            opacity={pressed ? 1 : 0.9}
          />
        );
      })}
    </g>
  );
}

function StatusProp({ pose, accent }: { pose: Pose; accent: string }) {
  if (pose.action !== "agent-work") return null;
  switch (pose.agentStatus) {
    case "thinking":
      return (
        <g transform="translate(11 -13)">
          {[0, 1, 2].map((i) => (
            <circle
              key={i}
              cx={i * 2.4}
              cy={0}
              r={0.9}
              fill={C.ink}
              opacity={0.35 + 0.65 * Math.max(0, Math.sin(pose.time * 6 - i * 0.9))}
            />
          ))}
        </g>
      );
    case "reading":
      return (
        <g transform={`translate(0 ${1.2 + Math.sin(pose.time * 3) * 0.3})`}>
          <path d="M -5 2 L 0 3 L 5 2 V 6 L 0 7 L -5 6 Z" fill="#FFF6E5" stroke={C.ink} strokeWidth={0.6} strokeLinejoin="round" />
          <path d="M 0 3 V 7" stroke={C.ink} strokeWidth={0.5} />
        </g>
      );
    case "searching": {
      const sway = Math.sin(pose.time * 2.6) * 2;
      return (
        <g transform={`translate(${10 + sway} -5)`}>
          <circle cx={0} cy={0} r={2.4} fill="#E9F4FF" fillOpacity={0.6} stroke={C.ink} strokeWidth={0.7} />
          <rect x={1.6} y={1.6} width={1} height={3} fill={C.ink} transform="rotate(-45 2.1 3.1)" />
        </g>
      );
    }
    case "running":
    case "writing":
    default: {
      const lines = 1 + Math.round(effortProfile(pose.effort).intensity * 3);
      return (
        <g transform={`translate(10 -17) rotate(6)`}>
          <rect x={0} y={0} width={10} height={7.4} rx={1.6} fill="#1E2440" stroke={C.ink} strokeWidth={0.6} />
          <circle cx={1.8} cy={1.6} r={0.45} fill="#FF6B6B" />
          <circle cx={3.1} cy={1.6} r={0.45} fill="#FFC857" />
          {Array.from({ length: lines }, (_, i) => (
            <rect
              key={i}
              x={1.4}
              y={3 + i * 1.1}
              width={((i * 37 + Math.floor(pose.time * 4)) % 5) + 3}
              height={0.55}
              rx={0.25}
              fill={accent}
            />
          ))}
        </g>
      );
    }
  }
}

function Orbs({ pose, front }: { pose: Pose; front: boolean }) {
  if (pose.orbs === 0) return null;
  const items = [];
  for (let i = 0; i < pose.orbs; i++) {
    const a = pose.orbPhase * 2 + (i / pose.orbs) * Math.PI * 2;
    const depth = Math.sin(a);
    if (front !== depth > 0) continue;
    items.push(
      <circle
        key={i}
        cx={Math.cos(a) * 14.5}
        cy={4 + pose.bob + Math.sin(a) * 2.6}
        r={1 + depth * 0.3}
        fill={pose.auraColor}
        stroke="#fff"
        strokeWidth={0.4}
        opacity={front ? 1 : 0.6}
      />,
    );
  }
  return <g>{items}</g>;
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
      return `${pose.agentStatus} at ${effortProfile(pose.effort).label.toLowerCase()} effort`;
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
