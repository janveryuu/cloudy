import { memo, useId, type CSSProperties } from "react";
import type { Particle, Pose } from "./engine";
import type { Expression, PetKind } from "./types";
import { effortProfile } from "./effort";
import { AuraLayer, BackLayer, FaceLayer, FriendLayer, HandsLayer, HeadLayer, slotOf, type Slot } from "./Accessories";

/**
 * Cloudy — the Claude pet. Pixel-creature body plan (blocky body, side arms,
 * four short legs, tall eyes) in sky blue, with a cloud tuft, blush and our
 * own expression set. Drawn on a 1-unit pixel grid centred on (0, 0);
 * feet rest on y = 8, the ground shadow sits on y = 10.
 */

const C = {
  body: "#6EA8FF",
  bodyLight: "#A9CCFF",
  bodyShade: "#4E86DD",
  ink: "#1C2747",
  blush: "#FF7FA8",
  cloud: "#FFFFFF",
  cloudShade: "#DCE9FF",
  tongue: "#FF7A8A",
  shadow: "#1C2747",
};

/** Body outline with one-pixel stepped corners. */
const BODY_PATH =
  "M -7 -7 H 7 V -6 H 8 V 4 H 7 V 5 H -7 V 4 H -8 V -6 H -7 Z";

const LEG_X = [-7, -4, 2, 5] as const;

export interface CloudyPetProps {
  pose: Pose;
  size?: number;
  className?: string;
  title?: string;
  /** Tight framing around the body, for avatars and icons. */
  portrait?: boolean;
  /** Equipped accessory ids (one per slot). */
  equipped?: readonly string[];
  /** Which pet to draw. Cloudy (Claude), Puff (Codex), Nova (Gemini), Mochi (default). */
  kind?: PetKind;
}

export const CloudyPet = memo(function CloudyPet({
  pose,
  size = 192,
  className,
  title = "Cloudy",
  portrait = false,
  equipped = [],
  kind = "cloudy",
}: CloudyPetProps) {
  const wear: Partial<Record<Slot, string>> = {};
  for (const id of equipped) {
    const slot = slotOf(id);
    if (slot) wear[slot] = id;
  }
  const moving = pose.action !== "idle" && pose.action !== "sleep";
  const uid = useId().replace(/:/g, "");
  // Nova never touches the ground: it hovers and drifts.
  const hover = kind === "nova" ? -2.6 + Math.sin(pose.time * 1.8) * 0.9 : 0;
  const lift = Math.max(0, -(pose.bob + hover));
  const shadowScale = Math.max(0.55, 1 - lift * 0.05);
  const effort = effortProfile(pose.effort);
  const typing =
    pose.action === "type" ||
    (pose.action === "agent-work" && pose.agentStatus === "writing");

  return (
    <svg
      viewBox={portrait ? "-12.5 -12 25 22" : "-26 -30 52 46"}
      width={size}
      height={portrait ? (size * 22) / 25 : (size * 46) / 52}
      className={className}
      role="img"
      aria-label={`${title}, ${describe(pose)}`}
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

      <AuraLayer id={wear.aura} pose={pose} />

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
          <BackLayer id={wear.back} t={pose.time} moving={moving} />
          <Body kind={kind} pose={pose} hideTuft={!!wear.head} />

          <Face expression={pose.expression} pose={pose} browAngle={effort.brow} />
          <FaceLayer id={wear.face} />
          <HeadLayer id={wear.head} t={pose.time} />
          {pose.action !== "drink" && <HandsLayer id={wear.hands} t={pose.time} arm={pose.arms[1] ?? 0} />}

          {pose.sweat && (
            <path d="M 9.2 -5.6 q 1 1.4 0 2.2 q -1 -0.8 0 -2.2 z" fill="#8FD3FF" stroke={C.ink} strokeWidth={0.4} />
          )}
        </g>

        {typing && <Keyboard pose={pose} />}
        {pose.action === "drink" && <Cup time={pose.time} />}
        <StatusProp pose={pose} accent={pose.auraColor} />
      </g>

      <FriendLayer id={wear.friend} t={pose.time} />
      <Orbs pose={pose} front />

      {pose.agentStatus === "needs-you" && <Bell angle={pose.bell} />}

      {pose.particles.map((p) => (
        <ParticleView key={p.id} p={p} />
      ))}
    </svg>
  );
});


// ------------------------------------------------------------------ bodies

const PALETTE: Record<PetKind, { body: string; light: string; shade: string }> = {
  cloudy: { body: C.body, light: C.bodyLight, shade: C.bodyShade },
  puff: { body: "#A8EBCB", light: "#D3F7E6", shade: "#74CFA4" },
  nova: { body: "#9D8CFF", light: "#C9BFFF", shade: "#7462E8" },
  mochi: { body: "#FFFFFF", light: "#FFFFFF", shade: "#E9E4F5" },
};

function Body({ kind, pose, hideTuft }: { kind: PetKind; pose: Pose; hideTuft: boolean }) {
  const p = PALETTE[kind];
  const armL = pose.arms[0] ?? 0;
  const armR = pose.arms[1] ?? 0;
  switch (kind) {
    case "puff":
      return (
        <g>
          {/* stubby feet */}
          {[-4.5, 2.5].map((x, i) => (
            <rect key={x} x={x} y={4.6 - (pose.legs[i * 2] ?? 0) * 1.6} width={2.4} height={2.6} rx={1} fill={p.shade} stroke={C.ink} strokeWidth={0.7} />
          ))}
          <circle cx={-9} cy={-0.6 - armL * 3} r={1.5} fill={p.body} stroke={C.ink} strokeWidth={0.7} />
          <circle cx={9} cy={-0.6 - armR * 3} r={1.5} fill={p.body} stroke={C.ink} strokeWidth={0.7} />
          {/* cloud body: overlapping puffs */}
          <path
            d="M -7.6 5 Q -9.8 5 -9.6 2 Q -10.4 -1.6 -7.4 -2.6 Q -7.6 -7 -3.4 -7.2 Q -1.4 -9.8 1.8 -8.4 Q 5.4 -9 6.4 -5.4 Q 10 -4.6 9.4 -0.8 Q 10.6 2.4 7.8 5 Z"
            fill={p.body}
            stroke={C.ink}
            strokeWidth={0.85}
            strokeLinejoin="round"
          />
          <path d="M -5.6 -5.2 Q -3.4 -7 -1 -6.4" fill="none" stroke={p.light} strokeWidth={1.1} strokeLinecap="round" />
          <path d="M -7.4 3.6 H 7.2" stroke={p.shade} strokeWidth={1} strokeLinecap="round" />
          {/* terminal-cursor tuft */}
          {!hideTuft && (
            <g transform="translate(1.6 -9.6)">
              <rect x={-0.4} y={-2.2} width={2.6} height={0.9} fill={C.ink} opacity={Math.floor(pose.time * 1.6) % 2 === 0 ? 1 : 0.25} />
              <path d="M -2.6 -3 L -1 -1.8 L -2.6 -0.6" fill="none" stroke={C.ink} strokeWidth={0.7} strokeLinecap="round" strokeLinejoin="round" />
            </g>
          )}
        </g>
      );
    case "nova": {
      const twinkle = 0.5 + Math.sin(pose.time * 3) * 0.5;
      return (
        <g>
          {/* sparkle trail instead of feet */}
          {[0, 1, 2].map((i) => (
            <circle key={i} cx={Math.sin(pose.time * 2 + i) * 2} cy={7 + i * 1.6} r={0.7 - i * 0.18} fill={p.light} opacity={0.8 - i * 0.25} />
          ))}
          <circle cx={-9.6} cy={-1 - armL * 3} r={1.3} fill={p.body} stroke={C.ink} strokeWidth={0.6} />
          <circle cx={9.6} cy={-1 - armR * 3} r={1.3} fill={p.body} stroke={C.ink} strokeWidth={0.6} />
          {/* four-point star body with a round middle */}
          <path
            d="M 0 -12 Q 1.8 -6.6 5.6 -6 Q 8.8 -5.2 11 -1 Q 8.8 3 5.6 3.8 Q 1.8 4.6 0 8 Q -1.8 4.6 -5.6 3.8 Q -8.8 3 -11 -1 Q -8.8 -5.2 -5.6 -6 Q -1.8 -6.6 0 -12 Z"
            fill={p.body}
            stroke={C.ink}
            strokeWidth={0.85}
            strokeLinejoin="round"
          />
          <ellipse cx={0} cy={-1} rx={6.4} ry={5.2} fill={p.light} opacity={0.35} />
          <path d="M -0.4 -10 Q 0.6 -7.4 2 -6.8" fill="none" stroke="#fff" strokeWidth={0.7} strokeLinecap="round" opacity={0.8} />
          {!hideTuft && (
            <path
              d="M 7 -9 l 0.5 1.2 l 1.2 0.5 l -1.2 0.5 l -0.5 1.2 l -0.5 -1.2 l -1.2 -0.5 l 1.2 -0.5 Z"
              fill="#FFE066"
              opacity={0.5 + twinkle * 0.5}
            />
          )}
        </g>
      );
    }
    case "mochi":
      return (
        <g>
          <path
            d="M -8 6 V -1 Q -8 -8 0 -8 Q 8 -8 8 -1 V 6 Q 6 4.4 4 6 Q 2 4.4 0 6 Q -2 4.4 -4 6 Q -6 4.4 -8 6 Z"
            fill={p.body}
            stroke="#3B2A25"
            strokeWidth={0.9}
            strokeLinejoin="round"
          />
          <circle cx={-8.6} cy={0.4 - armL * 3} r={1.3} fill={p.body} stroke="#3B2A25" strokeWidth={0.7} />
          <circle cx={8.6} cy={0.4 - armR * 3} r={1.3} fill={p.body} stroke="#3B2A25" strokeWidth={0.7} />
        </g>
      );
    default:
      return (
        <g>
          {/* Legs */}
          {LEG_X.map((x, i) => (
            <rect
              key={x}
              x={x}
              y={5 - (pose.legs[i] ?? 0) * 1.8}
              width={2}
              height={3}
              fill={p.shade}
              stroke={C.ink}
              strokeWidth={0.8}
              strokeLinejoin="miter"
            />
          ))}

          {/* Arms (pivot at the shoulder) */}
          <rect
            x={-10.4}
            y={-2}
            width={2.6}
            height={2.4}
            fill={p.body}
            stroke={C.ink}
            strokeWidth={0.8}
            transform={`translate(${-(pose.arms[0] ?? 0) * 0.6} ${-(pose.arms[0] ?? 0) * 3.2})`}
          />
          <rect
            x={7.8}
            y={-2}
            width={2.6}
            height={2.4}
            fill={p.body}
            stroke={C.ink}
            strokeWidth={0.8}
            transform={`translate(${(pose.arms[1] ?? 0) * 0.6} ${-(pose.arms[1] ?? 0) * 3.2})`}
          />

          {/* Body */}
          <path d={BODY_PATH} fill={p.body} stroke={C.ink} strokeWidth={0.9} strokeLinejoin="miter" />
          <rect x={-7} y={-6} width={14} height={1} fill={p.light} />
          <rect x={-6} y={-5} width={2} height={1} fill={p.light} />
          <rect x={-7} y={3} width={14} height={1} fill={p.shade} />

          {/* Cloud tuft (hidden under hats) */}
          <g display={hideTuft ? "none" : undefined} transform={`translate(3.5 -8.2) rotate(${Math.sin(pose.time * 2.4) * 4})`}>
            <path
              d="M -2.5 0 H -3 V -1 H -2 V -2 H 0 V -2.6 H 1.6 V -1.6 H 2.6 V -0.6 H 3 V 0.6 H -2.5 Z"
              fill={C.cloud}
              stroke={C.ink}
              strokeWidth={0.6}
              strokeLinejoin="miter"
            />
            <rect x={-2} y={-0.4} width={4.4} height={0.7} fill={C.cloudShade} />
          </g>

        </g>
      );
  }
}

// ------------------------------------------------------------------- face

function Face({ expression, pose, browAngle }: { expression: Expression; pose: Pose; browAngle: number }) {
  const lx = pose.lookX * 0.6;
  const ly = pose.lookY * 0.4;
  const blush = (
    <g opacity={pose.blush}>
      <rect x={-6.6} y={0.4} width={2} height={0.9} fill={C.blush} />
      <rect x={4.6} y={0.4} width={2} height={0.9} fill={C.blush} />
    </g>
  );

  switch (expression) {
    case "happy":
    case "joy":
    case "melt":
      return (
        <g>
          {blush}
          <path d={`M ${-4.6 + lx} -1.4 l 1 -1.2 l 1 1.2`} fill="none" stroke={C.ink} strokeWidth={0.8} strokeLinecap="square" strokeLinejoin="miter" />
          <path d={`M ${2.6 + lx} -1.4 l 1 -1.2 l 1 1.2`} fill="none" stroke={C.ink} strokeWidth={0.8} strokeLinecap="square" strokeLinejoin="miter" />
          {expression === "joy" ? (
            <g>
              <path d="M -1.6 0.6 H 1.6 V 1.6 H 1 V 2.4 H -1 V 1.6 H -1.6 Z" fill={C.ink} />
              <rect x={-0.6} y={1.7} width={1.2} height={0.7} fill={C.tongue} />
            </g>
          ) : (
            <path d="M -1.2 0.8 v 0.7 h 2.4 v -0.7" fill="none" stroke={C.ink} strokeWidth={0.7} />
          )}
        </g>
      );
    case "sleepy":
      return (
        <g>
          {blush}
          <rect x={-4.4} y={-1.2} width={2} height={0.7} fill={C.ink} />
          <rect x={2.4} y={-1.2} width={2} height={0.7} fill={C.ink} />
          <rect x={-0.4} y={1.1} width={0.9} height={0.8} fill={C.ink} />
        </g>
      );
    case "dizzy":
      return (
        <g>
          {blush}
          <g transform={`rotate(${pose.time * 400} -3.4 -1.4)`}>
            <circle cx={-3.4} cy={-1.4} r={1.2} fill="none" stroke={C.ink} strokeWidth={0.6} strokeDasharray="5 2" />
          </g>
          <g transform={`rotate(${pose.time * 400} 3.4 -1.4)`}>
            <circle cx={3.4} cy={-1.4} r={1.2} fill="none" stroke={C.ink} strokeWidth={0.6} strokeDasharray="5 2" />
          </g>
          <path d="M -1.6 1.4 l 0.8 -0.5 l 0.8 0.5 l 0.8 -0.5 l 0.8 0.5" fill="none" stroke={C.ink} strokeWidth={0.6} />
        </g>
      );
    default: {
      const open = expression === "surprised" ? 1.15 : 1;
      const h = 3.4 * open * Math.max(0.12, pose.eyeOpen);
      const top = -1.6 - h / 2 + ly;
      const brows = expression === "focused" || expression === "fierce";
      const angle = expression === "fierce" ? browAngle + 6 : browAngle;
      return (
        <g>
          {blush}
          <rect x={-4.3 + lx} y={top} width={1.7} height={h} fill={C.ink} />
          <rect x={2.6 + lx} y={top} width={1.7} height={h} fill={C.ink} />
          {pose.eyeOpen > 0.5 && (
            <>
              <rect x={-4.1 + lx} y={top + 0.3} width={0.6} height={0.6} fill="#fff" />
              <rect x={2.8 + lx} y={top + 0.3} width={0.6} height={0.6} fill="#fff" />
            </>
          )}
          {brows && (
            <>
              <rect x={-5} y={-4.6} width={2.6} height={0.7} fill={C.ink} transform={`rotate(${angle} -3.6 -4.2)`} />
              <rect x={2.4} y={-4.6} width={2.6} height={0.7} fill={C.ink} transform={`rotate(${-angle} 3.6 -4.2)`} />
            </>
          )}
          {expression === "surprised" ? (
            <rect x={-0.6} y={0.7} width={1.2} height={1.4} fill={C.ink} />
          ) : expression === "fierce" ? (
            <path d="M -1.6 0.9 H 1.6 V 1.9 H -1.6 Z" fill={C.ink} />
          ) : expression === "focused" ? (
            <rect x={-1} y={1.1} width={2} height={0.6} fill={C.ink} />
          ) : (
            <path d="M -1.2 0.8 v 0.7 h 2.4 v -0.7" fill="none" stroke={C.ink} strokeWidth={0.7} />
          )}
        </g>
      );
    }
  }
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
