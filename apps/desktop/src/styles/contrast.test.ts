/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type RGBA = [number, number, number, number];

function parse(c: string): RGBA {
  c = c.trim();
  if (c.startsWith("#")) {
    const h = c.slice(1);
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const m = c.match(/rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)(?:\s*[/,]\s*([\d.]+))?\s*\)/);
  if (!m) throw new Error(`can't parse ${c}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? Number(m[4]) : 1];
}

const mix = (f: number, b: number, a: number) => f * a + b * (1 - a);
const over = (fg: RGBA, bg: RGBA): RGBA => [mix(fg[0], bg[0], fg[3]), mix(fg[1], bg[1], fg[3]), mix(fg[2], bg[2], fg[3]), 1];

function lum([r, g, b]: RGBA) {
  const f = (v: number) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

const ratio = (a: RGBA, b: RGBA) => {
  const hi = Math.max(lum(a), lum(b));
  const lo = Math.min(lum(a), lum(b));
  return (hi + 0.05) / (lo + 0.05);
};

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
const themes = [...css.matchAll(/\[data-theme="(\w+)"\]\s*\{([^}]*)\}/g)].map(([, name = "", body = ""]) => {
  const vars: Record<string, string> = {};
  for (const [, k, v] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) if (k && v) vars[k] = v;
  return { name, vars };
});

describe("theme contrast (WCAG AA)", () => {
  it("found all 11 themes", () => expect(themes.length).toBe(11));
  for (const { name, vars } of themes) {
    it(name, () => {
      const get = (k: string) => vars[k] ?? "#000000";
      const bg = parse(get("bg"));
      const surface = over(parse(get("surface")), bg);
      const surface2 = over(parse(get("surface-2")), surface);
      const accentSoft = over(parse(get("accent-soft")), surface);
      const text = parse(get("text"));
      const muted = parse(get("text-muted"));
      const accent = parse(get("accent"));
      const onAccent = parse(get("on-accent"));
      const checks: [string, number, number][] = [
        ["text on surface", ratio(text, surface), 4.5],
        ["text on surface-2", ratio(text, surface2), 4.5],
        ["text on accent-soft", ratio(text, accentSoft), 4.5],
        ["muted on surface", ratio(muted, surface), 4.5],
        ["muted on surface-2", ratio(muted, surface2), 4.5],
        ["on-accent on accent", ratio(onAccent, accent), 4.5],
        ["accent text on surface", ratio(accent, surface), 4.5],
        ["accent text on surface-2", ratio(accent, surface2), 3],
        // Buttons and bars paint --accent-grad: on-accent must hold on every stop.
        ...[...get("accent-grad").matchAll(/#[0-9a-f]{6}/gi)].map(
          ([stop]): [string, number, number] => [`on-accent on gradient ${stop}`, ratio(onAccent, parse(stop)), 4.5],
        ),
      ];
      const failing = checks.filter(([, r, min]) => r < min).map(([what, r, min]) => `${what}: ${r.toFixed(2)} < ${min}`);
      expect(failing).toEqual([]);
    });
  }
});

// Glass themes over real Windows Acrylic: the desktop shows through, blurred
// and evened out by the acrylic's own luminosity layer. Check the CSS tint
// against a deliberately harsh mid-tone version of each acrylic base.
const appCss = readFileSync(new URL("./app.css", import.meta.url), "utf8");
const ACRYLIC_WORST: Record<string, string> = { glass: "#c8c8c8", glassdark: "#4a4a4a" };

describe("glass over Windows Acrylic (WCAG AA)", () => {
  it("app.css switches glass panels to the acrylic tint", () =>
    expect(appCss).toMatch(/html\[data-acrylic="on"\][^{]*\.theme-panel\s*\{[^}]*--glass-tint/));
  for (const [name, base] of Object.entries(ACRYLIC_WORST)) {
    it(name, () => {
      const vars = themes.find((t) => t.name === name)?.vars ?? {};
      const get = (k: string) => vars[k] ?? "#000000";
      // The tint is a gradient; its lighter-alpha end is the weaker one.
      const stops = [...get("glass-tint").matchAll(/rgb\([^)]*\)/g)].map((m) => parse(m[0]));
      const weakest = stops.reduce((a, b) => (b[3] < a[3] ? b : a));
      const panel = over(weakest, parse(base));
      const surface = over(parse(get("surface-2")), panel);
      const checks: [string, number, number][] = [
        ["text on panel", ratio(parse(get("text")), panel), 4.5],
        ["muted on panel", ratio(parse(get("text-muted")), panel), 4.5],
        ["muted on surface-2", ratio(parse(get("text-muted")), surface), 4.5],
        ["accent on panel", ratio(parse(get("accent")), panel), 3],
      ];
      const failing = checks.filter(([, r, min]) => r < min).map(([what, r, min]) => `${what}: ${r.toFixed(2)} < ${min}`);
      expect(failing).toEqual([]);
    });
  }
});

const homeCss = readFileSync(new URL("./home.css", import.meta.url), "utf8");
const looks = [...homeCss.matchAll(/\.home-root\[data-look="(\w+)"\]\s*\{([^}]*)\}/g)].map(([, name = "", body = ""]) => {
  const vars: Record<string, string> = {};
  for (const [, k, v] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) if (k && v) vars[k] = v;
  return { name, vars };
});

describe("Cloudy Home glass contrast (WCAG AA)", () => {
  it("found light and dark", () => expect(looks.map((l) => l.name)).toEqual(["light", "dark"]));
  for (const { name, vars } of looks) {
    it(name, () => {
      const get = (k: string) => vars[k] ?? "#000000";
      // Glass panels sit on the painted backdrop; cards sit on a panel.
      const backdrop = parse(get("bg-solid"));
      const surface = over(parse(get("surface")), backdrop);
      const surface2 = over(parse(get("surface-2")), surface);
      const accentSoft = over(parse(get("accent-soft")), surface);
      const text = parse(get("text"));
      const muted = parse(get("text-muted"));
      const accent = parse(get("accent"));
      const checks: [string, number, number][] = [
        ["text on backdrop", ratio(text, backdrop), 4.5],
        ["muted on backdrop", ratio(muted, backdrop), 4.5],
        ["text on surface", ratio(text, surface), 4.5],
        ["muted on surface", ratio(muted, surface), 4.5],
        ["muted on surface-2", ratio(muted, surface2), 4.5],
        ["text on accent-soft", ratio(text, accentSoft), 4.5],
        ["on-accent on accent", ratio(parse(get("on-accent")), accent), 4.5],
        ["accent text on surface", ratio(accent, surface), 4.5],
      ];
      const failing = checks.filter(([, r, min]) => r < min).map(([what, r, min]) => `${what}: ${r.toFixed(2)} < ${min}`);
      expect(failing).toEqual([]);
    });
  }
});

// Azure Glass overrides the sakura look tokens it changes.
const hues = [...homeCss.matchAll(/\.home-root\[data-look="(\w+)"\]\[data-hue="azure"\]\s*\{([^}]*)\}/g)].map(([, name = "", body = ""]) => {
  const vars: Record<string, string> = {};
  for (const [, k, v] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) if (k && v) vars[k] = v;
  return { name, vars };
});

const pairChecks = (get: (k: string) => string, backdrop: RGBA) => {
  const surface = over(parse(get("surface")), backdrop);
  const surface2 = over(parse(get("surface-2")), surface);
  const accentSoft = over(parse(get("accent-soft")), surface);
  const text = parse(get("text"));
  const muted = parse(get("text-muted"));
  const accent = parse(get("accent"));
  const onAccent = parse(get("on-accent"));
  const checks: [string, number, number][] = [
    ["text on backdrop", ratio(text, backdrop), 4.5],
    ["muted on backdrop", ratio(muted, backdrop), 4.5],
    ["text on surface", ratio(text, surface), 4.5],
    ["muted on surface", ratio(muted, surface), 4.5],
    ["muted on surface-2", ratio(muted, surface2), 4.5],
    ["text on accent-soft", ratio(text, accentSoft), 4.5],
    ["on-accent on accent", ratio(onAccent, accent), 4.5],
    ["accent text on surface", ratio(accent, surface), 4.5],
    ...[...get("accent-grad").matchAll(/#[0-9a-f]{6}/gi)].map(
      ([stop]): [string, number, number] => [`on-accent on gradient ${stop}`, ratio(onAccent, parse(stop)), 4.5],
    ),
  ];
  return checks.filter(([, r, min]) => r < min).map(([what, r, min]) => `${what}: ${r.toFixed(2)} < ${min}`);
};

describe("Azure Glass contrast (WCAG AA)", () => {
  it("found light and dark", () => expect(hues.map((l) => l.name)).toEqual(["light", "dark"]));
  for (const { name, vars } of hues) {
    it(name, () => {
      const base = looks.find((l) => l.name === name)?.vars ?? {};
      const get = (k: string) => vars[k] ?? base[k] ?? "#000000";
      expect(pairChecks(get, parse(get("bg-solid")))).toEqual([]);
    });
  }
});

// Home over real Acrylic: the acrylic tint's weaker stop over a harsh
// mid-tone stand-in for whatever desktop shows through.
const HOME_ACRYLIC_WORST: Record<string, string> = { light: "#c8c8c8", dark: "#4a4a4a" };
describe("Cloudy Home over Windows Acrylic (WCAG AA)", () => {
  for (const hue of ["sakura", "azure"]) {
    for (const { name, vars } of looks) {
      it(`${hue} ${name}`, () => {
        const over2 = hue === "azure" ? (hues.find((h) => h.name === name)?.vars ?? {}) : {};
        const get = (k: string) => over2[k] ?? vars[k] ?? "#000000";
        const stops = [...get("acrylic").matchAll(/rgb\([^)]*\)/g)].map((m) => parse(m[0]));
        expect(stops.length).toBeGreaterThan(0);
        const weakest = stops.reduce((a, b) => (b[3] < a[3] ? b : a));
        const backdrop = over(weakest, parse(HOME_ACRYLIC_WORST[name] ?? "#808080"));
        expect(pairChecks(get, backdrop)).toEqual([]);
      });
    }
  }
});
