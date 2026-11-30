import type { ReactElement } from "react";

/**
 * Crop drawings for the farm, in the same ink-outline style as the pets.
 * Drawn on a 32x32 box with the soil line at y = 26.
 */

const INK = "#3B2A1C";

export type Stage = "seed" | "sprout" | "growing" | "ready";

export function stageOf(progress: number): Stage {
  if (progress >= 1) return "ready";
  if (progress >= 0.6) return "growing";
  if (progress >= 0.2) return "sprout";
  return "seed";
}

const PRODUCE: Record<string, { leaf: string; fruit: (n: number) => ReactElement }> = {
  sunflower: {
    leaf: "#4C9A2A",
    fruit: () => (
      <g transform="translate(16 9)">
        {Array.from({ length: 10 }, (_, i) => (
          <ellipse key={i} cx={0} cy={-4.2} rx={1.6} ry={3} fill="#FFD43B" stroke={INK} strokeWidth={0.5} transform={`rotate(${i * 36})`} />
        ))}
        <circle r={2.8} fill="#8D5A2B" stroke={INK} strokeWidth={0.6} />
      </g>
    ),
  },
  carrot: {
    leaf: "#5FAE3A",
    fruit: () => <path d="M 13 20 L 16 29 L 19 20 Z" fill="#FF922B" stroke={INK} strokeWidth={0.7} strokeLinejoin="round" />,
  },
  strawberry: {
    leaf: "#4C9A2A",
    fruit: (n) => (
      <g>
        {[0, 1, 2].slice(0, n).map((i) => (
          <path key={i} d={`M ${9 + i * 6} 17 q 3 0 3 3 q -1.4 3.6 -3 4 q -1.6 -0.4 -3 -4 q 0 -3 3 -3 z`} fill="#FA5252" stroke={INK} strokeWidth={0.55} />
        ))}
      </g>
    ),
  },
  tomato: {
    leaf: "#4C9A2A",
    fruit: (n) => (
      <g>
        {[0, 1, 2].slice(0, n).map((i) => (
          <circle key={i} cx={10 + i * 6} cy={14 + (i % 2) * 4} r={2.6} fill="#F03E3E" stroke={INK} strokeWidth={0.55} />
        ))}
      </g>
    ),
  },
  corn: {
    leaf: "#74B816",
    fruit: () => (
      <g>
        <ellipse cx={13} cy={12} rx={2.2} ry={5} fill="#FFD43B" stroke={INK} strokeWidth={0.55} />
        <ellipse cx={19} cy={14} rx={2.2} ry={5} fill="#FFD43B" stroke={INK} strokeWidth={0.55} />
      </g>
    ),
  },
  pumpkin: {
    leaf: "#5C940D",
    fruit: () => (
      <g>
        <ellipse cx={16} cy={21} rx={8} ry={5.4} fill="#FD7E14" stroke={INK} strokeWidth={0.7} />
        <path d="M 12 17 Q 11 21 12 25.6 M 16 15.8 V 26.4 M 20 17 Q 21 21 20 25.6" fill="none" stroke="#D9480F" strokeWidth={0.6} />
        <rect x={15.2} y={13.4} width={1.6} height={3} rx={0.5} fill="#5C940D" stroke={INK} strokeWidth={0.4} />
      </g>
    ),
  },
  grapes: {
    leaf: "#5C940D",
    fruit: () => (
      <g>
        {[
          [14, 12], [17, 12], [20, 12], [15.5, 15], [18.5, 15], [17, 18],
        ].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={1.7} fill="#7048E8" stroke={INK} strokeWidth={0.45} />
        ))}
      </g>
    ),
  },
  eggplant: {
    leaf: "#5C940D",
    fruit: () => (
      <g>
        <path d="M 12 14 Q 9 22 14 25 Q 19 24 17 16 Z" fill="#7950F2" stroke={INK} strokeWidth={0.6} />
        <path d="M 19 13 Q 18 20 22 23 Q 26 20 22 13 Z" fill="#7048E8" stroke={INK} strokeWidth={0.6} />
      </g>
    ),
  },
};

export function CropSprite({ crop, stage, size = 56, t = 0 }: { crop: string; stage: Stage; size?: number; t?: number }) {
  const p = PRODUCE[crop] ?? PRODUCE.carrot!;
  const sway = Math.sin(t * 2 + crop.length) * 2;
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden style={{ overflow: "visible" }}>
      {/* soil mound */}
      <ellipse cx={16} cy={26.5} rx={9} ry={2.6} fill="#8B5E3C" stroke={INK} strokeWidth={0.6} />
      {stage === "seed" && (
        <g>
          <ellipse cx={16} cy={25.6} rx={1.4} ry={0.8} fill="#E9D8A6" stroke={INK} strokeWidth={0.4} />
          <path d="M 16 25 q 0.5 -1.4 1.6 -1.6" fill="none" stroke={p.leaf} strokeWidth={0.8} strokeLinecap="round" />
        </g>
      )}
      {stage === "sprout" && (
        <g transform={`rotate(${sway * 0.5} 16 26)`}>
          <path d="M 16 26 V 20" stroke={p.leaf} strokeWidth={1} />
          <path d="M 16 21 q -4 -1 -5 -4 q 4 0 5 4 z M 16 21 q 4 -1 5 -4 q -4 0 -5 4 z" fill={p.leaf} stroke={INK} strokeWidth={0.5} />
        </g>
      )}
      {(stage === "growing" || stage === "ready") && (
        <g transform={`rotate(${sway * (stage === "ready" ? 0.6 : 1)} 16 26)`}>
          <path d="M 16 26 V 12" stroke={p.leaf} strokeWidth={1.2} />
          {[
            [16, 22, -1], [16, 18, 1], [16, 15, -1],
          ].map(([x, y, d], i) => (
            <path
              key={i}
              d={`M ${x} ${y} q ${d! * 5} -1.5 ${d! * 6.5} -5 q ${d! * -5} 0.5 ${d! * -6.5} 5 z`}
              fill={p.leaf}
              stroke={INK}
              strokeWidth={0.5}
            />
          ))}
          {stage === "ready" ? p.fruit(3) : crop === "strawberry" || crop === "tomato" ? <g opacity={0.6}>{p.fruit(1)}</g> : null}
        </g>
      )}
    </svg>
  );
}

/** Small seed-packet icon for the picker. */
export function SeedIcon({ crop, size = 34 }: { crop: string; size?: number }) {
  return <CropSprite crop={crop} stage="ready" size={size} />;
}
