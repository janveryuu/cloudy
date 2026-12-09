import { describe, expect, it } from "vitest";
import { GLASS, ISLAND_SKINS } from "./skins";

type RGB = [number, number, number];
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
const over = (f: RGB, b: RGB, a: number): RGB => [0, 1, 2].map((i) => f[i]! * a + b[i]! * (1 - a)) as RGB;
const lum = (c: RGB) =>
  c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0);
const ratio = (a: RGB, b: RGB) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

// Worst desktop behind the live glass: pure white under dark tints, pure black under light ones.
const WORST: Record<"dark" | "light", RGB> = { dark: [255, 255, 255], light: [0, 0, 0] };

describe("island skins (WCAG AA)", () => {
  for (const s of ISLAND_SKINS) {
    const matte = hex(s.base);
    const veiled = over(s.dark ? [0, 0, 0] : [255, 255, 255], s.dark ? WORST.dark : WORST.light, GLASS.veil);
    const glass = over(matte, veiled, GLASS.tint);
    for (const [name, bg] of [["matte", matte], ["glass", glass]] as const) {
      it(`${s.id} ${name}: text and muted text read`, () => {
        expect(ratio(hex(s.text), bg)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(hex(s.muted), bg)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
