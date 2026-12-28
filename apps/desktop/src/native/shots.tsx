import "./install";
import "@fontsource-variable/nunito";
import { PetEngine, CATALOG, CLASSIC_LOOKS, PetScene, frameOf, friendFor, paintScene, onImagesReady, type AgentStatus, type PetAction, type Pose, type SceneProps } from "@cloudy/pet-rig";
import { NativeContext, host } from "./canvas";

/**
 * Still pictures of every pet, action and item, drawn from the same numbers
 * in a browser and by the native painter, so the two can be compared.
 * Used by scripts/native-shots.mjs only; never shipped.
 */

/** Width of a pet in pixels: other sizes stand in for other display scales. */
const SIZE = Number(import.meta.env.VITE_SHOT_SIZE) || 220;
const PAD = { x: SIZE * 0.2, top: SIZE * 0.127, bottom: SIZE * 0.055 };
export const WIDTH = Math.ceil(SIZE + PAD.x * 2);
export const HEIGHT = Math.ceil((SIZE * 46) / 52 + PAD.top + PAD.bottom);

interface Shot {
  name: string;
  scene: Partial<SceneProps>;
  play: (e: PetEngine, tick: (seconds: number) => void) => void;
}

// The same dice and the same hour every time.
let seed = 1;
Math.random = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
Date.prototype.getHours = () => 12;

const LOOKS: Partial<SceneProps>[] = [{ kind: "cloudy" }, { kind: "puff" }, { kind: "nova" }, ...CLASSIC_LOOKS.map((classic) => ({ kind: "mochi" as const, classic }))];
const lookName = (s: Partial<SceneProps>) => `${s.kind}${s.classic ? `-${s.classic}` : ""}`;

const agent = (status: AgentStatus, seconds = 2.3): Shot["play"] => (e, tick) => {
  e.setAgent(status, "high");
  tick(seconds);
};
const MOMENTS: Record<string, Shot["play"]> = {
  idle: (_, tick) => tick(1.4),
  type: (e, tick) => {
    for (let i = 0; i < 14; i++) {
      e.key();
      tick(0.07);
    }
  },
  pat: (e, tick) => {
    for (let i = 0; i < 8; i++) {
      e.stroke(i % 2 ? 12 : -12);
      tick(0.08);
    }
  },
  drag: (e, tick) => {
    e.dragStart();
    for (let i = 0; i < 8; i++) {
      e.dragMove(420, 80);
      tick(0.04);
    }
  },
  dizzy: (e, tick) => {
    e.dragStart();
    for (let i = 0; i < 10; i++) {
      e.dragMove(i % 2 ? 900 : -900, 0);
      tick(0.06);
    }
    e.dragEnd();
    tick(0.5);
  },
  scroll: (e, tick) => {
    e.scroll(400);
    tick(0.2);
  },
  thinking: agent("thinking"),
  reading: agent("reading"),
  searching: agent("searching"),
  running: agent("running", 3.4),
  writing: agent("writing"),
  delegating: agent("delegating"),
  compacting: agent("compacting"),
  "needs-you": agent("needs-you", 0.7),
  done: agent("done", 0.6),
  error: agent("error", 0.6),
  cheer: (e, tick) => {
    e.perform("cheer");
    tick(0.5);
  },
  drink: (e, tick) => {
    e.perform("drink");
    tick(0.9);
  },
  stretch: (e, tick) => {
    e.perform("stretch");
    tick(0.9);
  },
  sleep: (e, tick) => {
    e.setLab("sleep");
    tick(4);
  },
  levelup: (e, tick) => {
    e.spawnXp(25);
    tick(0.5);
  },
};

const shots: Shot[] = [];
for (const look of LOOKS) for (const [m, play] of Object.entries(MOMENTS)) shots.push({ name: `${lookName(look)}__${m}`, scene: look, play });
CATALOG.items.forEach((item, i) => {
  const look = LOOKS[i % LOOKS.length]!;
  shots.push({ name: `item-${item.id}__${lookName(look)}`, scene: { ...look, equipped: [item.id] }, play: MOMENTS.idle! });
  shots.push({ name: `item-${item.id}__cheer`, scene: { kind: "cloudy", equipped: [item.id] }, play: MOMENTS.cheer! });
});

function draw(ctx: CanvasRenderingContext2D, shot: Shot) {
  seed = 7;
  const engine = new PetEngine();
  const scene = { kind: "cloudy", ...shot.scene } as SceneProps;
  engine.setFriend(friendFor(scene));
  let pose: Pose = engine.tick(0);
  let prev: PetAction | null = null;
  shot.play(engine, (seconds) => {
    for (let left = seconds; left > 1e-6; left -= 0.02) {
      const was = pose.action;
      pose = engine.tick(Math.min(0.02, left));
      if (pose.action !== was) prev = was;
    }
  });
  const [vx, vy, vw] = frameOf(scene, false);
  const k = SIZE / vw;
  ctx.setTransform(k, 0, 0, k, PAD.x - vx * k, PAD.top - vy * k);
  paintScene(ctx, <PetScene {...scene} pose={pose} uid="shot" prev={prev} />, { t: pose.time, scale: k, reducedMotion: false });
}

const api = globalThis as unknown as Record<string, unknown>;
api.__shots = () => JSON.stringify({ width: WIDTH, height: HEIGHT, names: shots.map((s) => s.name) });

if ("__host" in globalThis) {
  const ctx = new NativeContext();
  api.__shot = (i: number) => {
    ctx.begin();
    draw(ctx as unknown as CanvasRenderingContext2D, shots[i]!);
    ctx.commit(1, 0, [0, 0, WIDTH, HEIGHT], 1);
    host().present(1, 0, 0, WIDTH, HEIGHT);
  };
  api.__event = () => undefined;
  api.__frame = () => -1;
} else {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [WIDTH, HEIGHT];
  const ctx = canvas.getContext("2d")!;
  let loaded = performance.now();
  onImagesReady(() => (loaded = performance.now()));
  const once = (i: number) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    draw(ctx, shots[i]!);
  };
  // Pictures load on first use: draw everything, wait for quiet, then draw for real.
  api.__ready = async () => {
    await document.fonts.load("800 34px 'Nunito Variable'", "+25 XP");
    shots.forEach((_, i) => once(i));
    while (performance.now() - loaded < 700) await new Promise((r) => setTimeout(r, 100));
  };
  api.__shot = (i: number) => {
    once(i);
    return canvas.toDataURL("image/png");
  };
}
