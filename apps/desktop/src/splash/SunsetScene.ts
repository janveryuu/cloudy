import { PetEngine, PetScene, paintScene, type Pose } from "@cloudy/pet-rig";

/**
 * The launch scene: Cloudy hopping from cloud to cloud through a sunset.
 * Sky and clouds are painted on a small grid and scaled up (one art pixel =
 * PX css px), so it matches the pets and stays cheap without a graphics card.
 */
export const SCENE_W = 480;
export const SCENE_H = 320;
const PX = 2;
const W = SCENE_W / PX;
const H = SCENE_H / PX;

/** Seconds per hop, and how the beat is split. */
const BEAT = 1.15;
const LAND = 0.2;
const CROUCH = 0.36;
/** Distance between the clouds Cloudy lands on, in art pixels. */
const STEP = 104;
const GROUND = 112;
export const EXIT_SECONDS = 0.75;

const TAU = Math.PI * 2;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => clamp(v) ** 2 * (3 - 2 * clamp(v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Repeatable 0..1 noise. */
const noise = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export interface Beat {
  /** Clouds travelled so far (fractional while in the air). */
  travel: number;
  /** Height above the cloud, 0..1. */
  air: number;
  squashX: number;
  squashY: number;
  tilt: number;
  /** How far the cloud under Cloudy is pressed down, art px. */
  dip: number;
  landed: boolean;
}

/** Where the hop is at time t. Continuous, and loops for as long as loading takes. */
export function beatAt(t: number): Beat {
  const n = Math.floor(t / BEAT);
  const p = t / BEAT - n;
  if (p < LAND) {
    // Land: splat, then spring back up.
    const q = p / LAND;
    const s = Math.cos(q * Math.PI * 1.5) * (1 - q);
    return { travel: n, air: 0, squashX: 1 + 0.2 * s, squashY: 1 - 0.22 * s, tilt: 0, dip: 5 * (1 - q) * Math.cos(q * 3), landed: true };
  }
  if (p < CROUCH) {
    // Wind up for the next leap.
    const q = Math.sin(((p - LAND) / (CROUCH - LAND)) * Math.PI);
    return { travel: n, air: 0, squashX: 1 + 0.12 * q, squashY: 1 - 0.16 * q, tilt: -3 * q, dip: 2 * q, landed: true };
  }
  const q = (p - CROUCH) / (1 - CROUCH);
  const stretch = Math.abs(1 - 2 * q);
  const launch = Math.min(1, q * 6) * Math.min(1, (1 - q) * 10);
  return {
    travel: n + lerp(q, smooth(q), 0.5),
    air: 4 * q * (1 - q),
    squashX: 1 - 0.1 * stretch * launch,
    squashY: 1 + 0.14 * stretch * launch,
    tilt: lerp(-9, 9, q) * launch,
    dip: 0,
    landed: false,
  };
}

const SKY: [number, string][] = [
  [0, "#4b2a63"],
  [0.18, "#7d3a72"],
  [0.36, "#c94f6d"],
  [0.54, "#f0714f"],
  [0.72, "#ff9f4d"],
  [0.88, "#ffc46b"],
  [1, "#ffe0a0"],
];

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];

function canvasOf(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}

/** Sky bands with a pixel-art dither between them, and the sun. */
function paintSky(): HTMLCanvasElement {
  const [c, ctx] = canvasOf(W, H);
  const img = ctx.createImageData(W, H);
  const bands = 22;
  const [sx, sy, sr] = [W * 0.5, H * 0.62, 34];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dither = ((x + y) % 2 ? 0.25 : -0.25) + (x % 2 ? 0.12 : -0.12);
      const v = clamp(Math.round((y / H) * bands + dither) / bands);
      const i = SKY.findIndex(([at]) => at >= v);
      const [a1, c1] = SKY[Math.max(0, i)]!;
      const [a0, c0] = SKY[Math.max(0, i - 1)]!;
      const q = a1 === a0 ? 0 : (v - a0) / (a1 - a0);
      const [p, r] = [rgb(c0), rgb(c1)];
      const d = Math.hypot(x - sx, y - sy);
      // Warm glow in three stepped rings, then the pale disc.
      const ring = d < sr ? 1 : Math.max(0, Math.floor(4 - (d - sr) / 13 + dither) / 4) * 0.42;
      const sun: [number, number, number] = d < sr ? [255, lerp(246, 205, clamp((y - sy + sr) / (sr * 2))), lerp(214, 122, clamp((y - sy + sr) / (sr * 2)))] : [255, 214, 140];
      const o = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) img.data[o + k] = lerp(lerp(p[k]!, r[k]!, q), sun[k]!, ring);
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

interface CloudTones {
  top: string;
  mid: string;
  low: string;
  rim: string;
}
const FAR: CloudTones = { top: "#e8837a", mid: "#d9707a", low: "#c05e7c", rim: "#ffb08a" };
const MID: CloudTones = { top: "#ffc09a", mid: "#f79c80", low: "#e07a78", rim: "#ffe2b0" };
const NEAR: CloudTones = { top: "#fff3dc", mid: "#ffd9b0", low: "#ffae82", rim: "#ffffff" };

/** One puffy pixel cloud: round lobes on a flat base, lit from the sun. */
function paintCloud(w: number, h: number, seed: number, tone: CloudTones): HTMLCanvasElement {
  const [c, ctx] = canvasOf(w, h);
  const lobes: [number, number, number][] = [];
  const n = Math.max(4, Math.round(w / 17));
  for (let i = 0; i < n; i++) {
    const q = (i + 0.5) / n;
    const r = h * (0.2 + 0.16 * Math.sin(q * Math.PI) + 0.17 * noise(seed + i));
    lobes.push([lerp(r, w - r, q), h - r - h * (0.12 + 0.22 * noise(seed + i + 3)) * Math.sin(q * Math.PI), r]);
  }
  const img = ctx.createImageData(w, h);
  const [top, mid, low, rim] = [tone.top, tone.mid, tone.low, tone.rim].map(rgb);
  const inside = (x: number, y: number) => y < h - 1 && lobes.some(([cx, cy, r]) => (x - cx) ** 2 + (y - cy) ** 2 < r * r || (y > cy && Math.abs(x - cx) < r));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!inside(x, y)) continue;
      const v = y / h + ((x + y) % 2 ? 0.04 : -0.04);
      const col = !inside(x, y - 1) ? rim : v < 0.5 ? top : v < 0.74 ? mid : low;
      const o = (y * w + x) * 4;
      img.data.set([...col!, 255], o);
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

interface Drifter {
  img: HTMLCanvasElement;
  x: number;
  y: number;
  /** Share of the ground's speed, plus a slow drift of its own. */
  depth: number;
  drift: number;
}

interface Puff {
  x: number;
  y: number;
  vx: number;
  born: number;
}

export class SunsetScene {
  private low = canvasOf(W, H);
  private sky = paintSky();
  private back: Drifter[] = [];
  private front: Drifter[] = [];
  private steps = [0, 1, 2].map((i) => paintCloud(70 + i * 4, 30, 40 + i * 9, NEAR));
  private puffs: Puff[] = [];
  private engine = new PetEngine();
  private last = 0;
  private wasDown = true;
  private exitAt: number | null = null;

  constructor(private canvas: HTMLCanvasElement, private reduced: boolean) {
    this.engine.reducedMotion = reduced;
    for (let i = 0; i < 6; i++) this.back.push({ img: paintCloud(54 + Math.round(noise(i) * 40), 18 + Math.round(noise(i + 5) * 8), i * 7, FAR), x: i * 62, y: 22 + noise(i + 2) * 46, depth: 0.12, drift: 1.6 });
    for (let i = 0; i < 5; i++) this.back.push({ img: paintCloud(76 + Math.round(noise(i + 20) * 50), 28 + Math.round(noise(i + 25) * 10), 100 + i * 7, MID), x: i * 82, y: 72 + noise(i + 9) * 34, depth: 0.34, drift: 3 });
    for (let i = 0; i < 4; i++) this.front.push({ img: paintCloud(130, 38, 200 + i * 7, NEAR), x: i * 96, y: 136 + noise(i + 30) * 8, depth: 1.35, drift: 5 });
  }

  /** Cloudy's last big jump; the clouds part behind it. */
  leave(t: number) {
    this.exitAt ??= t;
  }

  draw(t: number) {
    const dt = Math.min(0.1, Math.max(0, t - this.last));
    this.last = t;
    const [low, g] = this.low;
    const beat = this.reduced ? { ...beatAt(0.4 * BEAT - 0.001), squashX: 1, squashY: 1, dip: 0, travel: 0, tilt: 0 } : beatAt(t);
    const out = this.exitAt === null ? 0 : clamp((t - this.exitAt) / EXIT_SECONDS);
    const world = beat.travel * STEP;

    g.imageSmoothingEnabled = false;
    g.drawImage(this.sky, 0, 0);
    this.birds(g, t);
    this.bank(g, this.back, world, t, -out * 26);

    // The clouds Cloudy lands on. Cloud n sits under it when travel = n.
    const cx = W / 2;
    const base = Math.floor(beat.travel);
    for (let n = base - 2; n <= base + 3; n++) {
      const img = this.steps[((n % 3) + 3) % 3]!;
      const under = n === Math.round(beat.travel) && beat.landed;
      const bob = this.reduced ? 0 : Math.sin(t * 1.3 + n * 2) * 1.2;
      g.drawImage(img, Math.round(cx + (n - beat.travel) * STEP - img.width / 2), Math.round(GROUND - 8 + bob + (under ? beat.dip : 0) + out * 60));
    }

    if (beat.landed && !this.wasDown) for (let i = 0; i < 9; i++) this.puffs.push({ x: world + (noise(t + i) - 0.5) * 24, y: GROUND - 4, vx: (noise(t * 3 + i) - 0.5) * 70, born: t });
    this.wasDown = beat.landed;
    this.puffs = this.puffs.filter((p) => t - p.born < 0.55);
    for (const p of this.puffs) {
      const q = (t - p.born) / 0.55;
      const r = Math.round(3 * (1 - q)) + 1;
      g.globalAlpha = 1 - q;
      g.fillStyle = q < 0.4 ? "#fffaf0" : "#ffd9b0";
      g.fillRect(Math.round(cx + p.x - world + p.vx * q * 0.6), Math.round(p.y - 9 * q * (2 - q)), r, r);
    }
    g.globalAlpha = 1;
    this.sparkles(g, t);

    // Up to full size, then Cloudy on top at full resolution.
    const ctx = this.canvas.getContext("2d")!;
    const k = this.canvas.width / SCENE_W;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(low, 0, 0, SCENE_W, SCENE_H);

    const pose: Pose = {
      ...this.engine.tick(dt),
      action: "idle",
      expression: out > 0 || beat.air > 0.35 ? "joy" : "happy",
      // Pet units: the curl and feet trail the jump.
      bob: -beat.air * 8.5 - out * 34,
      squashX: beat.squashX,
      squashY: beat.squashY * (1 + 0.15 * Math.sin(out * Math.PI)),
      tilt: beat.tilt,
      arms: beat.landed ? [0, 0] : [0.5 + 0.5 * Math.sin(t * 22), 0.5 - 0.5 * Math.sin(t * 22)],
      particles: [],
    };
    const u = 4.6;
    ctx.save();
    ctx.translate(SCENE_W / 2, GROUND * PX - 8 * u + (beat.landed ? beat.dip * PX : 0) + 2);
    ctx.scale(u, u);
    paintScene(ctx, PetScene({ pose, uid: "splash", prev: null, kind: "cloudy", shadow: false }), { t, scale: u * k, reducedMotion: this.reduced });
    ctx.restore();

    // The nearest clouds pass in front.
    const [fg, f] = this.over;
    f.clearRect(0, 0, W, H);
    f.imageSmoothingEnabled = false;
    this.bank(f, this.front, world, t, out * 46);
    ctx.drawImage(fg, 0, 0, SCENE_W, SCENE_H);
  }

  private over = canvasOf(W, H);

  private bank(g: CanvasRenderingContext2D, clouds: Drifter[], world: number, t: number, dy: number) {
    for (const c of clouds) {
      const span = W + 160;
      const x = (((c.x - world * c.depth - (this.reduced ? 0 : t * c.drift)) % span) + span) % span;
      g.drawImage(c.img, Math.round(x - 140), Math.round(c.y + dy));
    }
  }

  private birds(g: CanvasRenderingContext2D, t: number) {
    g.fillStyle = "#6b2f5e";
    for (let i = 0; i < 4; i++) {
      const x = Math.round((((i * 17 + 30 + t * 9) % (W + 30)) + W + 30) % (W + 30)) - 15;
      const y = Math.round(34 + (i % 2) * 7 + i * 2 + Math.sin(t * 1.2 + i) * 2);
      const up = Math.sin(t * 9 + i * 2) > 0 ? -1 : 1;
      g.fillRect(x, y, 1, 1);
      for (const s of [-1, 1]) {
        g.fillRect(x + s, y + (up < 0 ? -1 : 0), 1, 1);
        g.fillRect(x + s * 2, y + up, 1, 1);
      }
    }
  }

  private sparkles(g: CanvasRenderingContext2D, t: number) {
    if (this.reduced) return;
    for (let i = 0; i < 16; i++) {
      const life = 2.4 + noise(i) * 2;
      const q = ((t + noise(i + 50) * life) % life) / life;
      const x = Math.round(noise(i + 70) * W + Math.sin(q * TAU + i) * 5);
      const y = Math.round(H * 0.95 - q * H * 0.75);
      g.globalAlpha = Math.sin(q * Math.PI) * 0.9;
      g.fillStyle = i % 3 ? "#ffe9b8" : "#ffffff";
      g.fillRect(x, y, 1, 1);
      if (i % 4 === 0 && q > 0.3 && q < 0.6) {
        g.fillRect(x - 1, y, 3, 1);
        g.fillRect(x, y - 1, 1, 3);
      }
    }
    g.globalAlpha = 1;
  }
}
