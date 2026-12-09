import { useEffect, useState } from "react";
import { ChevronUp } from "lucide-react";

export function useArtTint(art: string | null): [number, number, number] | null {
  const [tint, setTint] = useState<[number, number, number] | null>(null);
  useEffect(() => {
    if (!art) return;
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (!alive) return;
      const c = document.createElement("canvas");
      c.width = 8;
      c.height = 8;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 8, 8);
      const d = ctx.getImageData(0, 0, 8, 8).data;
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        // Weight saturated pixels so the tint isn't always muddy grey.
        const mx = Math.max(d[i]!, d[i + 1]!, d[i + 2]!);
        const mn = Math.min(d[i]!, d[i + 1]!, d[i + 2]!);
        const w = 1 + ((mx - mn) / 255) * 3;
        r += d[i]! * w;
        g += d[i + 1]! * w;
        b += d[i + 2]! * w;
        n += w;
      }
      setTint([r / n, g / n, b / n]);
    };
    img.src = art;
    return () => {
      alive = false;
    };
  }, [art]);
  return art ? tint : null;
}

/** Deep, legible base colour from an art tint. */
export function tintToBase(t: [number, number, number] | null): string {
  if (!t) return "rgb(38 40 48)";
  const [r, g, b] = t;
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const k = l > 90 ? 90 / l : 1; // keep it dark enough for white text
  return `rgb(${Math.round(r * k * 0.85)} ${Math.round(g * k * 0.85)} ${Math.round(b * k * 0.85)})`;
}

/** Opens the tray popover. */
export function TrayButton({ open, label, onOpen }: { open: boolean; label: string; onOpen: (x: number) => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={open}
      data-own-menu
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onOpen(r.left + r.width / 2);
      }}
      className="dock-item w-7 shrink-0"
    >
      <ChevronUp size={15} strokeWidth={2.4} aria-hidden style={{ color: "var(--d-muted)", transform: open ? "rotate(180deg)" : "none", transition: "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)" }} />
    </button>
  );
}
