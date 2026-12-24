import { TAU, bump, clamp01, cyc, ease, inside, lerp, rnd, wave, type Aura, type AuraFrame, type Brush } from "./brush";

/**
 * The fourteen auras. Each paints behind the pet and in front of it, grows
 * with effort (f.e), and bursts when the work is done (f.p). Big bright
 * changes stay under three a second.
 */

const { sin, cos, abs, max, min, floor, hypot } = Math;

/** 0..1 through the window [a, b] of the burst; 0 when there is none. */
const during = (f: AuraFrame, a: number, b: number) => (f.p == null ? 0 : clamp01((f.p - a) / (b - a)));
/** How strong the burst is now: up fast, down slowly. */
const surge = (f: AuraFrame) => (f.p == null ? 0 : ease(f.p / 0.12) * (1 - ease((f.p - 0.35) / 0.65)));

/** A ring of force racing outwards along the ground. */
function shock(b: Brush, f: AuraFrame, c: string, from = 0, to = 0.4) {
  const q = during(f, from, to);
  if (q <= 0 || q >= 1) return;
  const r = lerp(4, 25, 1 - (1 - q) ** 2);
  b.ring(f.cx, f.ground, r, r * 0.26, c, 1.1 * (1 - q) + 0.25, 1 - q);
  b.ring(f.cx, f.ground, r * 0.82, r * 0.21, "#FFFFFF", 0.4, (1 - q) * 0.8);
}

/** Things circling the pet: calls `draw` for those on the wanted side. */
function orbit(f: AuraFrame, n: number, speed: number, front: boolean, draw: (x: number, y: number, depth: number, i: number, a: number) => void, tilt = 5, rx = f.rx, cy = f.cy) {
  for (let i = 0; i < n; i++) {
    const a = f.s * speed + (i / n) * TAU;
    const depth = sin(a);
    if (depth > 0 !== front) continue;
    draw(f.cx + rx * cos(a), cy + tilt * depth, depth, i, a);
  }
}

/** Marks thrown out of the pet by the burst. */
function spray(f: AuraFrame, n: number, reach: number, draw: (x: number, y: number, o: number, i: number, q: number) => void, fall = 9) {
  if (f.p == null) return;
  const q = clamp01(f.p * 1.15);
  if (q >= 1) return;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd(i) * 0.7;
    // They leave from its outline, not its face.
    const d = lerp(f.rx * 0.85, reach, (0.35 + 0.65 * rnd(i + 40)) * (1 - (1 - q) ** 3));
    draw(f.cx + cos(a) * d, f.cy + sin(a) * d * 0.85 + fall * q * q, 1 - q ** 1.6, i, q);
  }
}

// --------------------------------------------------------------- the auras

/** Fire round the feet, sparks spiralling up, a pillar of flame when done. */
const EMBER = ["#7A1F12", "#D8431C", "#FF7A1F", "#FFC23D", "#FFF3B0"];
function flames(b: Brush, f: AuraFrame, front: boolean) {
  const hot = min(1.3, f.e + surge(f) * 0.9);
  const n = front ? 15 : 17;
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) / n) * 2 - 1;
    const k = i + (front ? 40 : 0);
    const x = f.cx + u * (f.rx + 1.5);
    const y = f.ground + (front ? 1 : -1) * Math.sqrt(max(0, 1 - u * u)) * 2.4 + 0.6;
    const lick = 0.72 + 0.2 * sin(f.t * 8 + k * 1.9) + 0.16 * sin(f.t * 5.3 + k * 0.83);
    // The near side stays low in the middle, so the pet is never hidden.
    const h = (front ? 1.6 + hot * (1 + 5 * abs(u) ** 3) : 4 + hot * 13 * (0.5 + 0.5 * abs(u))) * lick * (0.75 + 0.5 * rnd(k));
    const wide = min(4.4, 2 + h * 0.2);
    // Tongues: rows that narrow to a tip, swaying more the higher they are.
    EMBER.slice(1).forEach((c, layer) => {
      const [hh, ww] = [h * (1 - layer * 0.25), wide * (1 - layer * 0.22)];
      const rows = max(2, Math.ceil(hh / 0.81));
      for (let r = 0; r < rows; r++) {
        const q = r / rows;
        const w = ww * (q < 0.25 ? 0.82 + q * 0.72 : (1 - (q - 0.25) / 0.75) ** 0.75);
        b.px(x + q * q * (1.1 + h * 0.08) * sin(f.t * 6.5 + k - q * 2.5), y - r * 0.81 - 0.4, c, 0.96, max(1, Math.round(w / 0.54)), 1.6);
      }
    });
  }
}
const ember: Aura = {
  back(b, f) {
    b.glow(f.cx, f.ground - 3, 15 + 9 * f.e + 8 * surge(f), "#FF6A1F", 0.42 + 0.3 * f.e);
    flames(b, f, false);
    const pillar = surge(f);
    if (pillar > 0) for (const [w, c, o] of [[24, "#FF6A1F", 0.55], [15, "#FFB13D", 0.6], [7, "#FFF3B0", 0.6]] as const) b.shaft(f.cx, f.ground, w * (0.8 + 0.2 * wave(f.t, 0.4)), 42 * pillar, c, o * pillar, true);
  },
  front(b, f) {
    flames(b, f, true);
    shock(b, f, "#FF8A2B");
    const n = 14 + Math.round(16 * f.e);
    for (let i = 0; i < n; i++) {
      const q = cyc(f.s, 2.3 + rnd(i) * 1.6, rnd(i + 9) * 4);
      const a = rnd(i + 3) * TAU + q * 5;
      const x = f.cx + cos(a) * (f.rx + 1 - 5 * q);
      b.px(x, f.ground - q * 33, EMBER[2 + (i % 3)]!, bump(q) ** 0.6, q < 0.4 ? 2 : 1);
    }
    spray(f, 26, 27, (x, y, o, i, q) => b.px(x, y - 5 * q, EMBER[2 + (i % 3)]!, o, i % 3 ? 1 : 2));
  },
};

/** Beads run, fall and splash; a small rainbow stands behind. */
const RAINBOW = ["#FF6F7D", "#FFA24D", "#FFD94A", "#6FDB8B", "#55BDF5", "#9A86F2"];
const dew: Aura = {
  back(b, f) {
    const show = min(1, 0.5 + 0.35 * f.e + 0.5 * surge(f));
    const grow = 1 + 0.06 * surge(f);
    RAINBOW.forEach((c, i) => {
      const r = (f.rx + 2.6 - i * 0.95) * grow;
      const sweep = Math.PI * (1 + 0.02 * wave(f.t, 4));
      b.ring(f.cx, f.ground, r, r * 1.12, c, 0.95, show * (0.62 + 0.18 * wave(f.t, 3, i * 0.6)), Math.PI, Math.PI + sweep);
    });
    b.glow(f.cx, f.cy - 4, 20, "#BFF3FF", 0.35);
    b.art("leafL", f.cx - f.rx - 1.6, f.ground - 3.2, 8.4, 1, 5 * wave(f.t, 3.2));
    b.art("leafR", f.cx + f.rx + 1.6, f.ground - 3.6, 8.4, 1, -5 * wave(f.t, 3.2, 0.7));
  },
  front(b, f) {
    // Drops bead at the top of the arc, let go, and splash.
    const n = 7 + Math.round(9 * f.e);
    for (let i = 0; i < n; i++) {
      const q = cyc(f.s, 2.6 + rnd(i), rnd(i + 5) * 3);
      const u = rnd(i + 21) * 2 - 1;
      const x = f.cx + Math.sign(u) * (f.rx * 0.62 + abs(u) * f.rx * 0.5);
      const top = f.cy - f.ry * 0.9 + abs(u) * 6;
      const foot = f.ground + (rnd(i + 2) - 0.3) * 2;
      if (q < 0.36) b.art("drop", x, top, 2.6 * ease(q / 0.3), 0.95);
      else if (q < 0.72) {
        const d = (q - 0.36) / 0.36;
        b.art("drop", x, lerp(top, foot, d * d), 2.3, 0.95, 0, false, 0.82);
      } else {
        const d = (q - 0.72) / 0.28;
        b.ring(x, foot, 0.6 + 3.4 * d, 0.2 + 0.9 * d, "#4FC3E8", 0.42, 1 - d);
        for (const k of [-1, 0, 1]) b.px(x + k * 2.6 * d, foot - 3 * bump(d) + abs(k) * d, k ? "#7ADCF5" : "#FFFFFF", 1 - d);
      }
    }
    for (let i = 0; i < 5; i++) {
      const o = bump(cyc(f.t, 2.8, i * 0.56) / 0.5);
      b.star(f.cx + (rnd(i + 60) * 2 - 1) * (f.rx + 2), f.cy - 10 + rnd(i + 70) * 16, 1.1, "#8FF0D0", o);
    }
    shock(b, f, "#59CFEF");
    spray(f, 22, 25, (x, y, o, i, q) => b.art("drop", x, y, i % 3 ? 1.6 : 2.5, o, q * 200 + i * 40), 14);
  },
};

/** Vines climb both sides, flowers open along them, petals go round. */
function vine(b: Brush, f: AuraFrame, side: 1 | -1) {
  const grown = min(1, 0.62 + 0.38 * f.e + surge(f));
  const at = (q: number): [number, number] => {
    const a = q * 2.5;
    return [f.cx + side * (f.rx + 1.2 - 5.5 * q * q + 1.5 * sin(a * 2.4 + 0.4 * wave(f.t, 4))), f.ground - q * (f.ry * 2 + 5) + 0.4 * wave(f.t, 3, q * 5)];
  };
  const pts = Array.from({ length: 17 }, (_, i) => at((i / 16) * grown));
  b.line(pts, "#2F6B3A", 1.15);
  b.line(pts, "#62B45A", 0.6);
  for (let i = 1; i < 8; i++) {
    const q = i / 8;
    const open = ease((grown - q) * 7) * (1 + 0.08 * wave(f.t, 2.4, i));
    if (open <= 0.02) continue;
    const [x, y] = at(q);
    if (i % 2) {
      const [d, s] = [i % 4 === 1 ? 1 : -1, open * 1.9];
      b.fill([[x, y], [x + d * s, y - s * 0.75], [x + d * s * 1.9, y - s * 0.2], [x + d * s, y + s * 0.35]], i % 4 === 1 ? "#7CCB62" : "#4C9B4E");
    } else {
      // Five petals round a gold eye.
      const r = open * (i === 4 ? 1.7 : 1.35);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * TAU + 0.3 * wave(f.t, 5, i);
        b.px(x + cos(a) * r * 0.75, y + sin(a) * r * 0.75, k % 2 ? "#FF9CB8" : "#FFC2D3", 1, (r * 0.95) / 0.54);
      }
      b.px(x, y, "#FFD24D", 1, r / 0.8);
    }
  }
}
const PETALS = ["petalA", "petalB", "petalC"] as const;
const bloom: Aura = {
  back(b, f) {
    b.glow(f.cx, f.cy, 22, "#FFB6CC", 0.3 + 0.25 * f.e + 0.3 * surge(f));
    vine(b, f, -1);
    vine(b, f, 1);
    orbit(f, 9, 0.75, false, (x, y, d, i, a) => b.art(PETALS[i % 3]!, x, y + 2 * sin(a * 2 + i), 2.9 + d, 0.95, a * 57 + i * 50), 7);
  },
  front(b, f) {
    orbit(f, 9, 0.75, true, (x, y, d, i, a) => b.art(PETALS[i % 3]!, x, y + 2 * sin(a * 2 + i), 3 + d, 1, a * 57 + i * 50), 7);
    const n = 5 + Math.round(8 * f.e);
    for (let i = 0; i < n; i++) {
      const q = cyc(f.s, 4.4 + rnd(i) * 2, rnd(i + 8) * 6);
      b.art(PETALS[i % 3]!, f.cx + (rnd(i + 30) * 2 - 1) * 23 + 2.6 * sin(q * 9 + i), lerp(-29, 9, q), 1.9, bump(q) ** 0.4, 90 * sin(q * 7 + i));
    }
    b.art("berry", f.cx - f.rx + 1, f.ground - 0.6, 5.6, 1, 2 * wave(f.t, 3));
    spray(f, 26, 28, (x, y, o, i, q) => b.art(PETALS[i % 3]!, x + 3 * sin(q * 6 + i), y, 2.2 + rnd(i) * 1.4, o, q * 420 + i * 40), 7);
  },
};

/** Comb behind, honey running off a golden halo, bees on patrol. */
function bee(b: Brush, x: number, y: number, left: boolean, t: number) {
  const d = left ? -1 : 1;
  const up = sin(t * 38) > 0 ? 0.55 : 0.1;
  b.px(x - d * 0.1, y - 1.05 - up, "#DDF1FF", 0.95, 3, 2);
  b.px(x, y, "#4A2B12", 1, 5, 4);
  b.px(x, y, "#FFC93C", 1, 5, 2.6);
  b.px(x - d * 0.35, y, "#4A2B12", 1, 1, 2.8);
  b.px(x + d * 0.75, y, "#4A2B12", 1, 1, 2.8);
  b.px(x + d * 1.2, y - 0.2, "#4A2B12", 1, 1);
}
const honey: Aura = {
  back(b, f) {
    b.glow(f.cx, f.cy, 23, "#FFC23D", 0.34 + 0.2 * f.e + 0.3 * surge(f));
    // Comb cells light up in turn.
    const r = 3.2;
    let k = 0;
    for (let row = -2; row <= 2; row++)
      for (let col = -3; col <= 3; col++) {
        const x = f.cx + (col + (row % 2 ? 0.5 : 0)) * r * 1.86;
        const y = f.cy - 3 + row * r * 1.62;
        k += 1;
        if (hypot((x - f.cx) / (f.rx + 2), (y - f.cy) / (f.ry + 3)) > 1.02) continue;
        const lit = 0.24 + 0.5 * max(0, sin(f.s * 1.7 - k * 0.7)) * (0.5 + 0.5 * f.e) + 0.5 * surge(f);
        const hex = Array.from({ length: 6 }, (_, i): [number, number] => [x + r * 0.94 * sin((i / 6) * TAU), y + r * 0.94 * cos((i / 6) * TAU)]);
        b.fill(hex, "#FFB52E", lit * 0.8);
        b.line([...hex, hex[0]!], "#C9780F", 0.42, 0.35 + lit * 0.6);
      }
    orbit(f, 4, 1.15, false, (x, y, _d, i, a) => bee(b, x, y + 1.5 * sin(a * 3 + i), sin(a) > 0, f.t), 6);
  },
  front(b, f) {
    // The halo: a ring of honey that keeps dripping.
    const y0 = f.cy - f.ry - 2.6;
    const rx = 10.5;
    b.ring(f.cx, y0, rx, 2.5, "#A85A0A", 2.3);
    b.ring(f.cx, y0, rx, 2.5, "#F5A623", 1.5);
    b.ring(f.cx, y0 - 0.25, rx, 2.4, "#FFE07A", 0.42, 0.95, Math.PI * 1.05, Math.PI * 1.5);
    const n = 6;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      const x = f.cx - rx + u * rx * 2;
      // Only the ends of the halo drip in front, clear of the face.
      const lane = abs(u - 0.5) * 2;
      const q = cyc(f.s, 3.4 + rnd(i) * 1.4, rnd(i + 4) * 4);
      const y = y0 + 2.5 * Math.sqrt(max(0, 1 - ((x - f.cx) / rx) ** 2));
      const reach = (1.6 + 5 * lane) * (0.7 + 0.5 * f.e);
      const s = q < 0.6 ? ease(q / 0.6) : 1 - ease((q - 0.6) / 0.12);
      const len = reach * s;
      if (len > 0.5) {
        // A thread that thins as it stretches.
        b.fill([[x - 1.15, y], [x - 0.5, y + len], [x + 0.5, y + len], [x + 1.15, y]], "#A85A0A");
        b.fill([[x - 0.75, y - 0.2], [x - 0.26, y + len], [x + 0.26, y + len], [x + 0.75, y - 0.2]], "#F5A623");
      }
      if (q < 0.6) b.art("honeyDrop", x, y + reach * s + 0.7, 2.1, 1);
      else {
        const d = (q - 0.6) / 0.4;
        b.art("honeyDrop", x, lerp(y + reach, f.ground, d * d), 2.1, d < 0.92 ? 1 : 0);
      }
    }
    orbit(f, 4, 1.15, true, (x, y, _d, i, a) => bee(b, x, y + 1.5 * sin(a * 3 + i), sin(a) > 0, f.t), 6);
    b.star(f.cx + rx * cos(f.t * 0.9), y0 + 2.4 * sin(f.t * 0.9), 1.5, "#FFF3B0", 0.6 + 0.4 * wave(f.t, 1.6));
    shock(b, f, "#F5A623");
    spray(f, 20, 25, (x, y, o, i, q) => b.art(i % 3 ? "honeyDrop" : "honeyBig", x, y, i % 3 ? 1.7 : 2.6, o, q * 160), 13);
  },
};

/** Loose lights that draw together: a ring at work, a heart when it is done. */
const firefly: Aura = {
  back(b, f) {
    b.glow(f.cx, f.ground - 4, 20, "#A7D93E", 0.24 + 0.2 * f.e);
    // Grass with a breeze in it.
    for (let i = 0; i < 30; i++) {
      const x = f.cx - 23 + i * 1.59;
      const h = 2 + 4 * rnd(i) * (0.55 + 0.45 * min(1, abs(x - f.cx) / 12));
      const sway = 0.9 * sin(f.t * 1.6 + i * 0.35);
      b.line([[x, f.ground + 0.8], [x + sway * 0.4, f.ground + 0.8 - h * 0.6], [x + sway, f.ground + 0.8 - h]], i % 3 ? "#5E8C2A" : "#86B53A", 0.75, 0.95);
    }
    swarm(b, f, false);
  },
  front: (b, f) => swarm(b, f, true),
};
function swarm(b: Brush, f: AuraFrame, front: boolean) {
  const n = 26;
  const heart = f.p == null ? 0 : ease(f.p / 0.22) * (1 - ease((f.p - 0.78) / 0.22));
  const ring = ease((f.e - 0.3) / 0.4) * (1 - heart);
  for (let i = 0; i < n; i++) {
    if ((i % 2 === 0) !== front && heart < 0.05) continue;
    if (heart >= 0.05 && !front) continue;
    const [k1, k2] = [0.35 + rnd(i) * 0.5, 0.3 + rnd(i + 50) * 0.55];
    let x = f.cx + (f.rx + 4) * sin(f.s * k1 + i * 2.1) * (0.75 + 0.35 * rnd(i + 9));
    let y = f.cy - 2 + (f.ry + 3) * cos(f.s * k2 + i * 1.3) * (0.7 + 0.4 * rnd(i + 19));
    const a = f.s * 0.9 + (i / n) * TAU;
    x = lerp(x, f.cx + (f.rx + 1.5) * cos(a), ring);
    y = lerp(y, f.cy + (f.ry + 0.5) * sin(a), ring);
    const h = (i / n) * TAU;
    const beat = 1 + 0.06 * wave(f.t, 0.7);
    x = lerp(x, f.cx + 1.2 * 16 * sin(h) ** 3 * beat, heart);
    y = lerp(y, f.cy - 4 - 0.86 * (13 * cos(h) - 5 * cos(2 * h) - 2 * cos(3 * h) - cos(4 * h)) * beat, heart);
    const lit = max(0.3 + 0.6 * max(0, wave(f.t, 2.6 + rnd(i), i)), ring * 0.8, heart);
    b.glow(x, y, 3.1 + heart, heart > 0.4 ? "#FFB347" : "#D9F24A", lit * 0.85);
    b.star(x, y, 0.55, heart > 0.4 ? "#F08A24" : "#7FA31C", 0.55 + 0.45 * lit, heart > 0.4 ? "#FFE9A8" : "#F6FFA8");
  }
}

/** Ice grows out of the ground, then shatters into snow. */
function crystals(b: Brush, f: AuraFrame, front: boolean) {
  // The burst shatters them; they grow back after.
  const size = f.p == null ? 1 : f.p < 0.1 ? 1 + f.p : ease((f.p - 0.45) / 0.55);
  const n = front ? 8 : 13;
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * 2 - 1;
    if (front && abs(u) < 0.55) continue;
    const k = i + (front ? 30 : 0);
    const x = f.cx + u * (f.rx + 2.5);
    const y = f.ground + (front ? 1.4 : -1.2 * Math.sqrt(1 - u * u));
    const h = (front ? 3 + 3 * f.e : 5 + 13 * f.e + 3 * rnd(k)) * (0.45 + 0.55 * abs(u)) * size * (0.75 + 0.5 * rnd(k + 5)) * (1 + 0.03 * wave(f.t, 3, i));
    if (h < 0.4) continue;
    const lean = u * h * 0.42;
    const w = 1 + h * 0.13;
    const tip: [number, number] = [x + lean, y - h];
    const edge = "#3E8FD0";
    b.fill([[x - w - 0.3, y + 0.2], [x - w * 0.8 + lean * 0.8, y - h * 0.76], [tip[0], tip[1] - 0.5], [x + w * 0.8 + lean * 0.8, y - h * 0.72], [x + w + 0.3, y + 0.2]], edge);
    b.fill([[x - w, y], [x - w * 0.7 + lean * 0.8, y - h * 0.75], tip, [x, y]], "#DDF6FF");
    b.fill([[x, y], tip, [x + w * 0.7 + lean * 0.8, y - h * 0.7], [x + w, y]], "#83CDF5");
    b.line([[x - w * 0.35, y - h * 0.12], [x - w * 0.3 + lean * 0.7, y - h * 0.66]], "#FFFFFF", 0.4, 0.9);
    const g = cyc(f.t, 5, i * 0.83);
    if (g < 0.12) b.star(tip[0], tip[1], 1.6 * bump(g / 0.12), "#FFFFFF", bump(g / 0.12));
  }
}
const frost: Aura = {
  back(b, f) {
    b.glow(f.cx, f.cy, 23, "#9FDCFF", 0.36 + 0.2 * f.e + 0.35 * surge(f));
    b.art("flake", f.cx, f.cy - 5, 27 + 3 * wave(f.t, 5) + 7 * surge(f), 0.4 + 0.3 * f.e + 0.3 * surge(f), f.s * 14);
    crystals(b, f, false);
    snow(b, f, 0, 10);
  },
  front(b, f) {
    crystals(b, f, true);
    snow(b, f, 40, 7 + Math.round(10 * f.e));
    shock(b, f, "#8FD8FF");
    spray(f, 30, 30, (x, y, o, i, q) => {
      if (i % 4 === 0) return b.art("flake", x, y, 3, o, q * 300);
      const a = q * 9 + i;
      b.fill([[x + 1.5 * cos(a), y + 1.5 * sin(a)], [x + 0.7 * cos(a + 2), y + 0.7 * sin(a + 2)], [x + 0.9 * cos(a + 4), y + 0.9 * sin(a + 4)]], i % 2 ? "#BFEBFF" : "#6FC0F0", o * inside(x, y, 1));
    }, 12);
  },
};
function snow(b: Brush, f: AuraFrame, seed: number, n: number) {
  for (let i = seed; i < seed + n; i++) {
    const q = cyc(f.s, 4 + rnd(i) * 3, rnd(i + 7) * 7);
    const x = f.cx + (rnd(i + 11) * 2 - 1) * 24 + 2 * sin(q * 8 + i);
    const y = lerp(-29, f.ground, q);
    if (i % 4 === 0) b.art("flake", x, y, 2.4, bump(q) ** 0.5, q * 260);
    else {
      b.star(x, y, i % 3 ? 0.55 : 1.1, "#7CC4EE", bump(q) ** 0.5);
    }
  }
}

/** The sun going down behind the pet, clouds and birds crossing it. */
const dusk: Aura = {
  back(b, f) {
    const r = 15.5 + 0.4 * wave(f.t, 5) + 3 * surge(f);
    const y = f.cy - 3.5;
    b.glow(f.cx, y, r * 1.75, "#FF5F7E", 0.5 + 0.2 * f.e);
    // Rays turn slowly, long when the work is done.
    const n = 14;
    const far = r + 2.5 + 4.5 * f.e + 9 * surge(f);
    for (let i = 0; i < n; i++) {
      const a = f.s * 0.14 + (i / n) * TAU;
      b.beam(f.cx, y, a, 0.17, far * (i % 2 ? 0.92 : 1.06), i % 2 ? "#FF8A5C" : "#FFC05C", 0.85, r);
    }
    // The disc in bands, cooler towards the horizon.
    const bands = ["#FFE27A", "#FFC65A", "#FFA04D", "#FF7A55", "#F5557A", "#C93F8E", "#8A369B"];
    const step = (2 * r) / 28;
    for (let i = 0; i < 28; i++) {
      const v = -r + (i + 0.5) * step;
      // Slits widen towards the bottom, and drift down.
      const low = v / r;
      if (low > 0.05 && cyc(v - f.s * 0.7, 3.2) < 0.12 + low * 0.3) continue;
      const half = Math.sqrt(max(0, r * r - v * v));
      b.px(f.cx, y + v, bands[min(6, floor(((v + r) / (2 * r)) * 7))]!, 0.96, (half * 2) / 0.54, step / 0.5);
    }
    for (let i = 0; i < 6; i++) b.star(f.cx + (rnd(i + 3) * 2 - 1) * 23, -27 + rnd(i + 13) * 9, 0.9, "#FFE9A8", 0.35 + 0.6 * max(0, wave(f.t, 2.6, i * 1.4)));
    const x1 = cyc(f.s, 26) * 62 - 31;
    b.art("duskTop", f.cx + x1, f.cy - 21, 15, bump((x1 + 31) / 62) ** 0.4);
    // Birds.
    for (let i = 0; i < 4; i++) {
      const q = cyc(f.s, 11, i * 1.1 + floor(i / 3) * 4);
      const [x, by] = [lerp(-25, 25, q), f.cy - 13 + 2 * i - 5 * bump(q)];
      const w = 1 + 0.75 * sin(f.t * 8 + i * 2);
      b.line([[x - 1.8, by - w], [x - 0.5, by], [x, by + 0.35], [x + 0.5, by], [x + 1.8, by - w]], "#4A1840", 0.6, bump(q) ** 0.4);
    }
  },
  front(b, f) {
    const q = cyc(f.s, 20, 6);
    b.art("duskLow", f.cx - f.rx + 3 * wave(f.s, 9), f.ground - 0.5, 15, 1);
    b.art("duskLow", f.cx + f.rx + 1 - 3 * wave(f.s, 11), f.ground + 0.3, 13, 1, 0, true);
    b.art("duskTop", f.cx + lerp(-30, 30, q), f.ground + 1, 10, bump(q) ** 0.4 * 0.8);
    const n = 8 + Math.round(12 * f.e);
    for (let i = 0; i < n; i++) {
      const d = cyc(f.s, 3.4 + rnd(i) * 2, rnd(i + 2) * 5);
      b.px(f.cx + (rnd(i + 5) * 2 - 1) * 23, f.ground - 26 * d, i % 2 ? "#FFC05C" : "#FF7A8A", bump(d), i % 3 ? 1 : 2);
    }
    shock(b, f, "#FF7A55");
    spray(f, 24, 28, (x, y, o, i) => b.star(x, y, i % 3 ? 0.9 : 1.5, i % 2 ? "#FFC05C" : "#FF6F8F", o), 3);
  },
};

/** A storm of its own: cloud, rain, forked lightning, live ground. */
function bolt(b: Brush, x0: number, y0: number, x1: number, y1: number, seed: number, o: number, wide = 1) {
  const n = 8;
  const pts = Array.from({ length: n + 1 }, (_, i): [number, number] => [lerp(x0, x1, i / n) + (i % n ? (rnd(seed + i) - 0.5) * 5.4 : 0), lerp(y0, y1, i / n)]);
  const forks = [3, 5].map((k) => {
    const d = rnd(seed + k * 7) > 0.5 ? 1 : -1;
    const [x, y] = pts[k]!;
    return [[x, y], [x + d * 2.4, y + 1.6], [x + d * 2.8, y + 3.6], [x + d * 5, y + 5.4]] as [number, number][];
  });
  for (const [c, w] of [["#6A4BFF", 2.1], ["#7FE9FF", 1.15], ["#FFFFFF", 0.55]] as const) {
    b.line(pts, c, w * wide, o * (c === "#6A4BFF" ? 0.75 : 1));
    for (const k of forks) b.line(k, c, w * 0.6 * wide, o * 0.9);
  }
}
/** Strikes: when, where, how bright. Never closer than 0.9 s. */
function strike(f: AuraFrame): { k: number; q: number } {
  const gap = 0.95;
  const k = floor(f.t / gap);
  const calm = f.e < 0.3 ? 4 : f.e < 0.6 ? 3 : f.e < 0.85 ? 2 : 1;
  return k % calm === 0 ? { k, q: (f.t / gap - k) * gap } : { k, q: 9 };
}
const thunder: Aura = {
  back(b, f) {
    const { k, q } = strike(f);
    const o = q < 0.34 ? 1 - q / 0.34 : 0;
    const side = rnd(k) > 0.5 ? 1 : -1;
    const top = f.cy - f.ry - 4;
    b.glow(f.cx, f.cy - 4, 25, "#5B6CFF", 0.28 + 0.2 * f.e + 0.18 * o);
    if (o > 0) {
      const x = f.cx + side * (f.rx * 0.75 + rnd(k + 3) * 4);
      bolt(b, f.cx + side * 7, top, x, f.ground, k * 13, o);
      b.glow(x, f.ground, 7, "#8FEAFF", o * 0.8);
      b.ring(x, f.ground, 1 + 14 * q, 0.4 + 3 * q, "#8FEAFF", 0.5, o);
    }
    for (let i = 0; i < 12 + 12 * f.e; i++) {
      const d = cyc(f.s, 0.8, rnd(i) * 0.8);
      const x = f.cx + (rnd(i + 4) * 2 - 1) * 21 - 2 * d;
      b.line([[x, lerp(top, f.ground, d)], [x - 0.5, lerp(top, f.ground, d) + 2]], "#5FC4E8", 0.42, 0.75 * bump(d) ** 0.5);
    }
  },
  front(b, f) {
    const top = f.cy - f.ry - 5;
    const puff = 1 + 0.02 * wave(f.t, 2.4) + 0.05 * f.e;
    b.art("stormL", f.cx - 7.5 + 1.1 * wave(f.t, 5), top, 19 * puff);
    b.art("stormR", f.cx + 7.5 - 1.1 * wave(f.t, 6), top - 0.4, 18 * puff);
    const { q } = strike(f);
    if (q < 0.3) b.glow(f.cx, top, 13, "#C9D6FF", 0.55 * (1 - q / 0.3));
    // Static crawls round the feet.
    const n = 3 + Math.round(4 * f.e);
    for (let i = 0; i < n; i++) {
      const a = f.s * 1.3 + (i / n) * TAU;
      const jag = Array.from({ length: 5 }, (_, j): [number, number] => {
        const aa = a + j * 0.085;
        return [f.cx + (f.rx + 1) * cos(aa), f.ground - 0.3 + 2.4 * sin(aa) - (j % 2 ? 1.5 : 0) * (0.6 + rnd(floor(f.t * 9) + i + j))];
      });
      b.line(jag, "#5B5BE8", 0.9, 0.65);
      b.line(jag, "#A9F4FF", 0.45);
    }
    // Done: two great bolts, one after the other.
    if (f.p != null)
      for (const [at, s] of [[0.02, -1], [0.24, 1]] as const) {
        const d = during(f, at, at + 0.2);
        if (d > 0 && d < 1) {
          bolt(b, f.cx + s * 6, top, f.cx + s * (f.rx + 1), f.ground, 71 + s, 1 - d, 1.5);
          b.glow(f.cx + s * (f.rx + 1), f.ground, 10, "#8FEAFF", 0.9 * (1 - d));
        }
      }
    shock(b, f, "#8FEAFF", 0.05, 0.45);
    spray(f, 18, 25, (x, y, o, i) => b.star(x, y, i % 3 ? 0.9 : 1.5, i % 2 ? "#8FEAFF" : "#FFE45C", o), 6);
  },
};

/** Curtains of light folding across the sky. */
const aurora: Aura = {
  back(b, f) {
    const high = 1 + 0.55 * f.e + 0.7 * surge(f);
    for (let i = 0; i < 14; i++) b.star(f.cx + (rnd(i + 90) * 2 - 1) * 25, -29 + rnd(i + 100) * 22, i % 4 ? 0.5 : 1.1, "#BFD9FF", 0.25 + 0.7 * max(0, wave(f.t, 2.2 + rnd(i) * 2, i)));
    const layers: [string, number, number, number][] = [["#8F6BFF", 0.31, 0, 5], ["#3FA9FF", 0.42, 2, 2.5], ["#35F0A0", 0.56, 4, 0]];
    for (const [c, speed, off, lift] of layers)
      for (let i = 0; i < 24; i++) {
        const u = i / 23;
        // Folds: the foot of the curtain snakes, and gathers light where it turns.
        const fold = sin(u * 8 + f.s * speed * 2.2 + off) + 0.55 * sin(u * 17 - f.s * speed * 1.5 + off);
        const x = f.cx - 24 + u * 48 + 1.6 * cos(u * 8 + f.s * speed * 2.2 + off);
        const y = f.cy + 2.5 - lift + fold * 2.7;
        const bright = 0.42 + 0.33 * abs(cos(u * 8 + f.s * speed * 2.2 + off)) + 0.2 * wave(f.t, 1.9, i * 1.7);
        b.shaft(x, y, 3.1, (15 + 5 * sin(u * 5 - f.s * speed + off)) * high, c, bright * (0.75 + 0.25 * f.e + 0.2 * surge(f)) * bump(0.06 + u * 0.88) ** 0.6);
      }
  },
  front(b, f) {
    // A ribbon passes in front of the feet and joins the sky.
    for (const [c, w, o, d] of [["#8F6BFF", 2.3, 0.4, 0.5], ["#35F0A0", 1.5, 0.75, 0], ["#E2FFF2", 0.45, 0.9, 0]] as const)
      b.line(Array.from({ length: 25 }, (_, i): [number, number] => { const u = i / 24; return [f.cx - 22 + u * 44, f.ground - 1.5 - 9 * abs(u - 0.5) ** 1.4 * 2 + 1.5 * sin(u * 9 + f.s * 1.4) + d]; }), c, w, o);
    const n = 9 + Math.round(12 * f.e);
    for (let i = 0; i < n; i++) {
      const q = cyc(f.s, 3 + rnd(i) * 2, rnd(i + 6) * 5);
      b.px(f.cx + (rnd(i + 17) * 2 - 1) * 23 + sin(q * 7 + i), f.ground - 30 * q, ["#7CFFC4", "#A78BFF", "#7FD0FF"][i % 3]!, bump(q), i % 3 ? 1 : 2);
    }
    spray(f, 28, 29, (x, y, o, i) => b.star(x, y, i % 3 ? 0.9 : 1.7, ["#5CFFB4", "#A78BFF", "#7FD0FF"][i % 3]!, o), -5);
  },
};

/** Crystal shards in orbit, breaking the light into beams. */
const SHARDS = ["shardA", "shardB", "shardC"] as const;
const prism: Aura = {
  back(b, f) {
    b.glow(f.cx, f.cy, 22, "#FFFFFF", 0.4 + 0.3 * surge(f));
    // Two fans of colour turning against each other.
    const reach = 21 + 5 * f.e + 8 * surge(f);
    const open = 0.075 + 0.04 * f.e + 0.03 * surge(f);
    for (let k = 0; k < 4; k++) {
      const base = (k % 2 ? -1 : 1) * f.s * 0.32 + (k / 4) * TAU;
      RAINBOW.forEach((c, i) => {
        const a = base + (i - 2.5) * open;
        b.beam(f.cx, f.cy, a, open, reach, c, 0.66 + 0.1 * f.e + 0.16 * surge(f), 0, 0.86);
      });
    }
    orbit(f, 6, 0.8, false, (x, y, d, i, a) => shard(b, f, x, y, d, i, a), 7);
  },
  front(b, f) {
    orbit(f, 6, 0.8, true, (x, y, d, i, a) => shard(b, f, x, y, d, i, a), 7);
    for (let i = 0; i < 6 + 8 * f.e; i++) {
      const q = cyc(f.t, 1.9, rnd(i) * 1.9);
      b.star(f.cx + (rnd(i + 31) * 2 - 1) * 22, f.cy + (rnd(i + 41) * 2 - 1) * 17, 1.7 * bump(q), RAINBOW[i % 6]!, bump(q));
    }
    shock(b, f, "#C79BFF");
    spray(f, 30, 30, (x, y, o, i, q) => {
      const a = q * 8 + i;
      b.fill([[x + 1.7 * cos(a), y + 1.7 * sin(a)], [x + 0.8 * cos(a + 1.6), y + 0.8 * sin(a + 1.6)], [x - 1.7 * cos(a), y - 1.7 * sin(a)], [x - 0.8 * cos(a + 1.6), y - 0.8 * sin(a + 1.6)]], RAINBOW[i % 6]!, o * inside(x, y, 1));
    }, 5);
  },
};
function shard(b: Brush, f: AuraFrame, x: number, y: number, d: number, i: number, a: number) {
  const bob = 1.6 * sin(f.t * 1.4 + i * 2);
  b.glow(x, y + bob, 4.4, RAINBOW[i % 6]!, 0.55);
  b.art(SHARDS[i % 3]!, x, y + bob, (i % 3 ? 7 : 4.6) * (1 + 0.22 * d), 1, 16 * sin(f.t * 0.9 + i) + a * (i % 2 ? 12 : -12));
}

/** Two rune circles: one standing behind, one lying underfoot as a portal. */
const RUNES = ["1011101", "1101011", "1110010", "0111101", "1010111", "1101110", "0110111", "1011010"];
function rune(b: Brush, x: number, y: number, k: number, c: string, o: number, s = 1) {
  const bits = RUNES[k % RUNES.length]!;
  // Little signs on a 3 x 5 grid, mirrored.
  for (let i = 0; i < 7; i++) if (bits[i] === "1") {
    const [cx, cy] = [i % 2, floor(i / 2) - 1.5];
    b.px(x + cx * 0.6 * s, y + cy * 0.6 * s, c, o, s);
    if (cx) b.px(x - 0.6 * s, y + cy * 0.6 * s, c, o, s);
  }
}
const arcane: Aura = {
  back(b, f) {
    const on = 0.72 + 0.28 * f.e;
    const r = 17.5 + 0.5 * wave(f.t, 4) + 3 * surge(f);
    const y = f.cy - 3.5;
    b.glow(f.cx, y, 26, "#8A4DFF", 0.42 + 0.22 * f.e + 0.3 * surge(f));
    for (const [rr, c, w] of [[r, "#5A22B8", 1.4], [r, "#C79BFF", 0.55], [r - 3.6, "#5A22B8", 1], [r - 3.6, "#FFC95C", 0.42]] as const) b.ring(f.cx, y, rr, rr, c, w, on);
    // An eight-point star turning inside, runes turning the other way.
    for (const off of [0, Math.PI / 4]) {
      const star = [0, 1, 2, 3, 4].map((i): [number, number] => { const a = f.s * 0.28 + off + (i / 4) * TAU; return [f.cx + (r - 3.6) * cos(a), y + (r - 3.6) * sin(a)]; });
      b.line(star, "#5A22B8", 1.05, 0.75 * on);
      b.line(star, "#B98BFF", 0.42, on);
    }
    for (let i = 0; i < 12; i++) {
      const a = -f.s * 0.35 + (i / 12) * TAU;
      rune(b, f.cx + (r - 1.75) * cos(a), y + (r - 1.75) * sin(a), i, i % 3 ? "#E7D2FF" : "#FFD98A", 0.55 + 0.45 * max(0, sin(f.s * 2 + i)), 0.85);
    }
    portal(b, f, false);
  },
  front(b, f) {
    portal(b, f, true);
    const n = 6 + Math.round(8 * f.e);
    for (let i = 0; i < n; i++) {
      const q = cyc(f.s, 3.2 + rnd(i), rnd(i + 3) * 4);
      const u = rnd(i + 23) * 2 - 1;
      const x = f.cx + Math.sign(u) * (10 + 9 * abs(u));
      rune(b, x, f.ground - 27 * q, i, i % 2 ? "#C79BFF" : "#FFC95C", bump(q), 1);
    }
    b.art("goldStar", f.cx - f.rx - 1, f.cy - f.ry + 1 + wave(f.t, 2.6), 5.5 * (0.86 + 0.14 * wave(f.t, 1.7)), 1);
    b.art("goldStar", f.cx + f.rx + 1.5, f.cy + 3 - wave(f.t, 3), 3.6 * (0.86 + 0.14 * wave(f.t, 1.3)), 1);
    spray(f, 20, 28, (x, y, o, i, q) => rune(b, x, y - 6 * q, i, i % 2 ? "#C79BFF" : "#FFD36B", o, 1.4), -2);
  },
};
function portal(b: Brush, f: AuraFrame, front: boolean) {
  const [from, to] = front ? [0, Math.PI] : [Math.PI, TAU];
  const rx = f.rx + 2 + 4 * surge(f);
  if (!front) {
    b.ring(f.cx, f.ground, rx * 0.5, 1.7, "#6A2BD9", 3.6, 0.55);
    const s = surge(f);
    for (const [w, c, o] of [[30, "#8A4DFF", 0.6], [18, "#C79BFF", 0.65], [8, "#FFF0C9", 0.6]] as const) b.shaft(f.cx, f.ground + 1, w, 42 * s, c, o * s, true);
  }
  b.ring(f.cx, f.ground, rx, 3.6, "#5A22B8", 1.5, 0.95, from, to);
  b.ring(f.cx, f.ground, rx, 3.6, "#D9B8FF", 0.6, 1, from, to, [2.6, 1.5], -f.s * 4);
  b.ring(f.cx, f.ground, rx - 3.4, 2.5, "#FFC95C", 0.5, 0.95, from, to, [1.4, 1.8], f.s * 5);
  for (let i = 0; i < 8; i++) {
    const a = f.s * 0.5 + (i / 8) * TAU;
    if (sin(a) > 0 !== front) continue;
    b.glow(f.cx + rx * cos(a), f.ground + 3.6 * sin(a), 2.1, "#C79BFF", 0.9);
    b.px(f.cx + rx * cos(a), f.ground + 3.6 * sin(a), "#FFFFFF", 1, 2);
  }
}

/** Stars streaming past at warp speed, a planet swinging round. */
const stars: Aura = {
  back(b, f) {
    b.glow(f.cx, f.cy - 3, 27, "#3550FF", 0.4 + 0.2 * f.e);
    const warp = min(1.4, 0.18 + 0.75 * f.e + surge(f));
    const n = 60;
    for (let i = 0; i < n; i++) {
      const a = rnd(i) * TAU;
      const q = cyc(f.s * (0.55 + 0.45 * f.e), 1.5 + rnd(i + 5), rnd(i + 15) * 3);
      const d = 7 + 25 * q ** 1.6;
      const len = (0.6 + 10 * q ** 1.5) * warp;
      const [ca, sa] = [cos(a), sin(a) * 0.86];
      const c = ["#5C7CFF", "#7FE3FF", "#FFD98A", "#FFFFFF"][i % 4]!;
      const [ex, ey] = [f.cx + ca * (d + len), f.cy - 3 + sa * (d + len)];
      b.line([[f.cx + ca * d, f.cy - 3 + sa * d], [ex, ey]], c, 0.42 + 0.5 * q, min(1, q * 3.5) * (1 - max(0, q - 0.85) / 0.15) * inside(ex, ey, 0));
    }
    b.ring(f.cx, f.cy, f.rx + 3, 7, "#5C7CFF", 0.42, 0.7, Math.PI, TAU, [1.6, 1.3], f.s * 3);
    planet(b, f, false);
  },
  front(b, f) {
    b.ring(f.cx, f.cy, f.rx + 3, 7, "#5C7CFF", 0.42, 0.35, 0, Math.PI, [1.6, 1.3], f.s * 3);
    planet(b, f, true);
    b.art("yellowStar", f.cx - f.rx + 1, f.cy - f.ry - 2, 4.6 * (0.85 + 0.15 * wave(f.t, 1.9)), 1);
    b.art("blueStar", f.cx - f.rx - 2, f.ground - 4, 4.4 * (0.85 + 0.15 * wave(f.t, 2.3, 1)), 1);
    const q = cyc(f.s, 5.2) / 0.3;
    if (q < 1) b.art("comet", lerp(27, -25, q), lerp(-27, -8, q), 9, bump(q) ** 0.5);
    shock(b, f, "#7FE3FF");
    spray(f, 26, 30, (x, y, o, i) => b.star(x, y, i % 3 ? 1 : 1.9, ["#7FE3FF", "#FFD98A", "#8C9BFF"][i % 3]!, o), 0);
  },
};
function planet(b: Brush, f: AuraFrame, front: boolean) {
  const a = f.s * 0.62;
  if (sin(a) > 0 !== front) return;
  const [x, y, r] = [f.cx + (f.rx + 3) * cos(a), f.cy + 7 * sin(a), 2.7 * (1 + 0.25 * sin(a))];
  const g = b.g;
  b.ring(x, y, r * 1.85, r * 0.5, "#7A4A12", 0.9, 1, Math.PI, TAU);
  b.ring(x, y, r * 1.85, r * 0.5, "#FFD98A", 0.5, 1, Math.PI, TAU);
  g.globalAlpha = 1;
  for (const [rr, c, off] of [[r + 0.42, "#3B1A5C", 0], [r, "#B04FD0", 0], [r * 0.78, "#E886D8", -0.28], [r * 0.34, "#FFD0EE", -0.42]] as const) {
    g.fillStyle = c;
    g.beginPath();
    g.arc(x + off * r, y + off * r, rr, 0, TAU);
    g.fill();
  }
  b.ring(x, y, r * 1.85, r * 0.5, "#7A4A12", 0.9, 1, 0, Math.PI);
  b.ring(x, y, r * 1.85, r * 0.5, "#FFD98A", 0.5, 1, 0, Math.PI);
}

/** The sea comes round the pet; now and then a fish leaps through. */
function sea(b: Brush, f: AuraFrame, front: boolean) {
  const high = 1 + 0.9 * f.e + 1.4 * surge(f);
  const n = 40;
  for (let i = 0; i <= n; i++) {
    const u = (i / n) * 2 - 1;
    const arc = Math.sqrt(max(0, 1 - u * u));
    const x = f.cx + u * (f.rx + 4);
    const foot = f.ground + (front ? 1 : -1) * arc * 2.2 + 0.8;
    const swell = sin(u * 7 - f.s * 2.6 * (front ? 1 : -1)) + 0.5 * sin(u * 13 + f.s * 3.3);
    const h = max(0.5, (front ? 1.3 + 3.2 * abs(u) ** 2 : 3.8 + 3 * abs(u)) + swell * 0.85) * (front ? 0.75 + 0.25 * high : high);
    b.px(x, foot - h / 2, front ? "#1B9DB8" : "#13748F", front ? 0.86 : 0.9, 2.45, h / 0.54);
    b.px(x, foot - h * 0.72, front ? "#4AD0DE" : "#1B9DB8", 0.9, 2.45, (h * 0.4) / 0.54);
    b.px(x, foot - h, swell > 0.55 ? "#FFFFFF" : "#BFF3F5", 1, 2.45, swell > 0.55 ? 2 : 1);
  }
}
const waves: Aura = {
  back(b, f) {
    b.glow(f.cx, f.ground - 6, 24, "#35C9E0", 0.36);
    sea(b, f, false);
    // Water arches up and over behind it.
    const up = min(0.9, 0.52 + 0.35 * f.e + 0.2 * surge(f));
    const at = (q: number, off: number): [number, number] => {
      // Thick at the root, thin at the crest; ripples run along it.
      const a = Math.PI * (1 - q * 0.96);
      const r = off * (4.6 - 3.6 * (q / up) ** 1.4) + 0.75 * sin(q * 17 - f.s * 5 + off);
      return [f.cx + (f.rx + 1.5 + r) * cos(a), f.ground - 2 - (f.ry * 2 - 1 + r) * sin(a)];
    };
    const band = (lo: number, hi: number, c: string, o: number) => {
      const steps = Array.from({ length: 25 }, (_, i) => (i / 24) * up);
      b.fill([...steps.map((q) => at(q, lo)), ...steps.reverse().map((q) => at(q, hi))], c, o);
    };
    band(-0.55, 0.62, "#13748F", 0.95);
    band(-0.4, 0.45, "#24A9C4", 1);
    band(0.05, 0.36, "#6BE0EA", 1);
    band(0.4, 0.62, "#EFFFFF", 1);
    // The crest breaks into foam and falls away.
    const [tx, ty] = at(up, 0);
    for (let i = 0; i < 9; i++) b.px(tx + 1.9 * cos(i * 2.2 + f.t) * (0.5 + rnd(i)), ty + 1.5 * sin(i * 1.7 + f.t * 1.3), i % 3 ? "#FFFFFF" : "#BFF3F5", 1, 2 + (i % 3));
    for (let i = 0; i < 7; i++) {
      const q = cyc(f.t, 1.1, i * 0.157);
      b.px(tx + 1 + 5 * q * rnd(i + 3) + 1.5 * q, ty + 13 * q * q, i % 2 ? "#6BE0EA" : "#E4FEFF", 1 - q, i % 2 ? 2 : 1);
    }
    fish(b, f, false);
  },
  front(b, f) {
    b.art("waveL", f.cx - f.rx - 1.6, f.ground - 4 + 0.9 * wave(f.s, 2.4), 9.5 * (1 + 0.12 * f.e), 1);
    b.art("waveR", f.cx + f.rx + 1.6, f.ground - 4 + 0.9 * wave(f.s, 2.4, 2), 9.5 * (1 + 0.12 * f.e), 1);
    sea(b, f, true);
    for (let i = 0; i < 6 + 5 * f.e; i++) {
      const q = cyc(f.s, 3.6 + rnd(i) * 2, rnd(i + 5) * 5);
      b.art("bubble", f.cx + (rnd(i + 44) * 2 - 1) * 23 + sin(q * 8 + i), f.ground - 2 - 25 * q, 1.4 + 1.8 * rnd(i), bump(q) ** 0.6);
    }
    fish(b, f, true);
    spray(f, 24, 26, (x, y, o, i) => b.px(x, y, i % 2 ? "#4AD0DE" : "#E4FEFF", o, i % 3 ? 2 : 3), 16);
  },
};
function fish(b: Brush, f: AuraFrame, front: boolean) {
  const q = f.p != null ? during(f, 0.1, 0.6) : cyc(f.s, 6.5) / 0.2;
  if (q <= 0 || q >= 1) return;
  // Up on the near side, down behind.
  if (q < 0.5 !== front) return;
  const a = Math.PI * q;
  const [x, y] = [f.cx - (f.rx - 2) * cos(a), f.ground - 2 - 25 * sin(a)];
  const g = b.g;
  g.save();
  g.translate(x, y);
  g.rotate(Math.atan2(-25 * cos(a), (f.rx - 2) * sin(a)));
  const flick = sin(f.t * 26) * 0.7;
  b.fill([[-2.2, 0], [-4.6, -1.9 + flick], [-4, flick], [-4.6, 1.9 + flick]], "#B53A12");
  g.globalAlpha = 1;
  g.fillStyle = "#7A2408";
  g.beginPath();
  g.ellipse(0, 0, 3.1, 1.75, 0, 0, TAU);
  g.fill();
  g.fillStyle = "#FF8A2B";
  g.beginPath();
  g.ellipse(0, 0, 2.65, 1.35, 0, 0, TAU);
  g.fill();
  b.fill([[0.3, -1.2], [1, -1.2], [1, 1.2], [0.3, 1.2]], "#FFF1DC");
  b.fill([[-1.4, -1], [-0.8, -1.2], [-0.8, 1.2], [-1.4, 1]], "#FFF1DC");
  b.fill([[1.6, -0.5], [2.1, -0.5], [2.1, 0], [1.6, 0]], "#1E0B14");
  g.restore();
  for (let i = 0; i < 4; i++) b.px(x - 1.5 * i * sin(a) - 1, y + 2 + i * 1.3, "#BFF3F5", 0.9 - 0.2 * i);
}

/** Moonrise over drifting cloud; the pet's shadows step out (PetScene). */
const moon: Aura = {
  back(b, f) {
    const y = f.cy - 6 + 0.7 * wave(f.t, 6) - 2.5 * f.e;
    const r = 13.5 + 0.8 * f.e + 2 * surge(f);
    b.glow(f.cx, y, r * 2, "#8F9BFF", 0.5 + 0.2 * f.e + 0.2 * surge(f));
    const g = b.g;
    for (const [rr, c, o] of [[r + 0.6, "#5A5FC4", 1], [r, "#EDEBFF", 1]] as const) {
      g.globalAlpha = o;
      g.fillStyle = c;
      g.beginPath();
      g.arc(f.cx, y, rr, 0, TAU);
      g.fill();
    }
    // Night eats one edge: the bright part is a crescent.
    g.save();
    g.beginPath();
    g.arc(f.cx, y, r, 0, TAU);
    g.clip();
    b.fill([[f.cx - 30, y - 30], [f.cx + 30, y - 30], [f.cx + 30, y + 30], [f.cx - 30, y + 30]], "#5E63B8", 0.92);
    g.globalAlpha = 1;
    g.fillStyle = "#F4F1FF";
    g.beginPath();
    g.arc(f.cx, y, r, 0, TAU);
    g.arc(f.cx - 5.6, y - 3.4, r * 0.86, 0, TAU, true);
    g.fill("evenodd");
    for (const [u, v, s] of [[0.72, 0.32, 1.5], [0.42, 0.78, 1.1], [0.84, -0.12, 0.9]] as const) {
      g.fillStyle = "#C9C6EE";
      g.beginPath();
      g.arc(f.cx + u * r, y + v * r, s, 0, TAU);
      g.fill();
    }
    g.restore();
    for (let i = 0; i < 16; i++) b.star(f.cx + (rnd(i + 200) * 2 - 1) * 25, -29 + rnd(i + 210) * 24, i % 4 ? 0.5 : 1.3, "#C9CEFF", 0.3 + 0.7 * max(0, wave(f.t, 2 + 2 * rnd(i), i)));
    const x = cyc(f.s, 24) * 60 - 30;
    b.art("cloudR", f.cx + x, y + 3, 14, bump((x + 30) / 60) ** 0.4 * 0.95);
    const q = cyc(f.s, 7) / 0.12;
    if (q < 1) b.line([[lerp(24, -4, q), lerp(-29, -18, q)], [lerp(24, -4, q) + 6 * bump(q), lerp(-29, -18, q) - 2.4 * bump(q)]], "#FFFFFF", 0.55, bump(q));
  },
  front(b, f) {
    b.art("cloudL", f.cx - f.rx + 1 + 2.4 * wave(f.s, 10), f.ground - 0.6, 13);
    b.art("cloudR", f.cx + f.rx - 2.4 * wave(f.s, 12), f.ground - 0.8, 12.5);
    // Leaves carried on the night wind.
    const n = 4 + Math.round(8 * f.e);
    for (let i = 0; i < n; i++) {
      const q = cyc(f.s, 2.8 + rnd(i) * 1.5, rnd(i + 4) * 4);
      const [x, y] = [lerp(25, -25, q), f.cy - 14 + 24 * rnd(i + 14) + 3 * sin(q * 7 + i)];
      const a = q * 11 + i;
      b.fill([[x + 1.3 * cos(a), y + 1.3 * sin(a)], [x + 0.5 * cos(a + 1.6), y + 0.5 * sin(a + 1.6)], [x - 1.3 * cos(a), y - 1.3 * sin(a)], [x - 0.5 * cos(a + 1.6), y - 0.5 * sin(a + 1.6)]], i % 2 ? "#5358B0" : "#8B90E8", bump(q) ** 0.5);
    }
    // Done: one clean slash of light.
    const s = during(f, 0.04, 0.3);
    if (s > 0 && s < 1) {
      const [a, z] = [ease(s * 1.5), ease(s * 1.5 - 0.5)];
      b.fill([[lerp(-25, 25, z), lerp(8, -26, z)], [lerp(-25, 25, (a + z) / 2) - 1.3, lerp(8, -26, (a + z) / 2) - 1.3], [lerp(-25, 25, a), lerp(8, -26, a)], [lerp(-25, 25, (a + z) / 2) + 1.3, lerp(8, -26, (a + z) / 2) + 1.3]], "#FFFFFF", 1);
    }
    shock(b, f, "#A9B0FF", 0.2, 0.6);
    spray(f, 22, 27, (x, y, o, i) => b.star(x, y, i % 3 ? 0.9 : 1.7, i % 2 ? "#C9CEFF" : "#8B90E8", o), 2);
  },
};

export const AURAS: Record<string, Aura> = {
  aura_ember: ember,
  aura_dew: dew,
  aura_bloom: bloom,
  aura_honey: honey,
  aura_firefly: firefly,
  aura_frost: frost,
  aura_dusk: dusk,
  aura_thunder: thunder,
  aura_aurora: aurora,
  aura_prism: prism,
  aura_arcane: arcane,
  aura_stars: stars,
  aura_waves: waves,
  aura_moon: moon,
};
