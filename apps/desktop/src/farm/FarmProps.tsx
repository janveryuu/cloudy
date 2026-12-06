import { CropSprite } from "./CropSprite";

/**
 * Small hand-drawn props and effects for the farm, in the same warm ink
 * outline as the crops. All decorative: callers keep them aria-hidden and
 * pointer-events: none.
 */

const INK = "#3B2A1C";

export function WateringCan({ size = 30 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 24" width={size} height={(size * 24) / 32} aria-hidden>
      <path d="M22 9 L30 3.5 L31 5 L24 12 Z" fill="#c8794a" stroke={INK} strokeWidth="1.1" strokeLinejoin="round" />
      <circle cx="30.4" cy="4.1" r="1.6" fill="#e39a66" stroke={INK} strokeWidth="0.9" />
      <path d="M5 8 Q5 6 7 6 H20 Q22 6 22 8 V19 Q22 21 20 21 H7 Q5 21 5 19 Z" fill="#d98a52" stroke={INK} strokeWidth="1.2" />
      <path d="M7.5 9 H12" stroke="#f5c08f" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M8 6 Q13 -1 19 6" fill="none" stroke={INK} strokeWidth="1.6" />
      <path d="M5 11 Q1 13 3 17 L5 17" fill="none" stroke={INK} strokeWidth="1.4" />
    </svg>
  );
}

export function SeedPouch({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 26" width={size} height={(size * 26) / 24} aria-hidden>
      <path d="M6 9 Q3 14 4 20 Q5 24 12 24 Q19 24 20 20 Q21 14 18 9 Z" fill="#d9b77e" stroke={INK} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M7 9 Q12 11 17 9 L18 6 Q12 7.5 6 6 Z" fill="#c49a5c" stroke={INK} strokeWidth="1.1" strokeLinejoin="round" />
      <path d="M8 7 Q12 3 16 7" fill="none" stroke="#8b5e3c" strokeWidth="1.3" />
      <circle cx="12" cy="17" r="2.6" fill="#7cb342" stroke={INK} strokeWidth="0.9" />
      <path d="M12 14.4 Q13.5 12.5 15 13" fill="none" stroke={INK} strokeWidth="0.8" />
    </svg>
  );
}

export function Basket({ size = 34, crop }: { size?: number; crop?: string | null }) {
  return (
    <span className="relative inline-block" style={{ width: size, height: size * 0.82 }} aria-hidden>
      {crop && (
        <span className="absolute left-1/2 -translate-x-1/2" style={{ top: -size * 0.32 }}>
          <CropSprite crop={crop} stage="ready" size={size * 0.75} />
        </span>
      )}
      <svg viewBox="0 0 34 28" width={size} height={size * 0.82} className="absolute inset-0">
        <path d="M6 10 Q17 -6 28 10" fill="none" stroke="#8b5e3c" strokeWidth="2.2" />
        <path d="M3 11 H31 L27.5 25 Q27 27 25 27 H9 Q7 27 6.5 25 Z" fill="#d6a564" stroke={INK} strokeWidth="1.3" strokeLinejoin="round" />
        <path d="M5 15.5 H29 M6 20 H28" stroke="#a87a3f" strokeWidth="1.2" />
        <path d="M11 11 L12 27 M17 11 V27 M23 11 L22 27" stroke="#a87a3f" strokeWidth="1" />
        <path d="M2.5 10 H31.5 V12.5 H2.5 Z" fill="#c08c4c" stroke={INK} strokeWidth="1.1" />
      </svg>
    </span>
  );
}

export function CloudPuff({ size = 46 }: { size?: number }) {
  return (
    <svg viewBox="0 0 46 26" width={size} height={(size * 26) / 46} aria-hidden>
      <path
        d="M10 22 Q2 22 3 15.5 Q4 10 10 10.5 Q12 3 20 3.5 Q27 4 29 10 Q35 7.5 39 12 Q44 13 43 18 Q42 22 36 22 Z"
        fill="#ffffff"
        stroke="#9fb8cc"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M12 14 Q14 11 18 12" fill="none" stroke="#d7e6f2" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Drop({ size = 8 }: { size?: number }) {
  return (
    <svg viewBox="0 0 8 11" width={size} height={(size * 11) / 8} aria-hidden>
      <path d="M4 0.5 Q7.5 5.5 7.2 7.5 Q6.8 10.5 4 10.5 Q1.2 10.5 0.8 7.5 Q0.5 5.5 4 0.5 Z" fill="#5fb3f0" stroke="#2f6f9f" strokeWidth="0.8" />
    </svg>
  );
}

export function Coin({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="0 0 18 18" width={size} height={size} aria-hidden>
      <circle cx="9" cy="9" r="8" fill="#f5c542" stroke="#9a6a00" strokeWidth="1.3" />
      <circle cx="9" cy="9" r="5" fill="none" stroke="#d99a00" strokeWidth="1.2" />
      <path d="M6.5 6 L8 5" stroke="#fff3c4" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function Leaf({ size = 14, color = "#8fbf4d" }: { size?: number; color?: string }) {
  return (
    <svg viewBox="0 0 14 10" width={size} height={(size * 10) / 14} aria-hidden>
      <path d="M1 8 Q3 1 13 1 Q11 9 1 8 Z" fill={color} stroke="#4e7d36" strokeWidth="0.9" strokeLinejoin="round" />
      <path d="M2 7.5 Q6 5 11 2" fill="none" stroke="#4e7d36" strokeWidth="0.7" />
    </svg>
  );
}

/** Wooden stake with a little lock sign, planted in a locked clover patch. */
export function LockStake({ size = 30 }: { size?: number }) {
  return (
    <svg viewBox="0 0 30 34" width={size} height={(size * 34) / 30} aria-hidden>
      <rect x="13" y="14" width="4" height="19" rx="1" fill="#a8763f" stroke={INK} strokeWidth="1.1" />
      <rect x="3" y="3" width="24" height="15" rx="3" fill="#c9924f" stroke={INK} strokeWidth="1.2" />
      <path d="M5 7 H25" stroke="#e0b277" strokeWidth="1.2" />
      <rect x="11" y="9" width="8" height="6.5" rx="1.2" fill="#5a3c24" />
      <path d="M12.6 9 V7.6 Q15 4.6 17.4 7.6 V9" fill="none" stroke="#5a3c24" strokeWidth="1.5" />
    </svg>
  );
}

/** Three little puffs of dust. */
export function Dust() {
  return (
    <span className="farm-dust" aria-hidden>
      <i />
      <i />
      <i />
    </span>
  );
}
