import { useEffect, useRef, type ReactElement } from "react";
import { slotOf } from "../Accessories";
import { useLoopsPaused } from "../loops";
import type { ClassicLook } from "../sprites/looks";
import type { PetKind } from "../types";
import { LivePet, usePetController } from "../usePetEngine";
import { onImagesReady, paintScene } from "../stage/painter";
import { ITEM_ART } from "./art";
import { Friend } from "./friends/Friend";
import { FRIEND_KINDS, type FriendPose } from "./friends/brain";
import { ItemSprite } from "./ItemSprite";
import { MOTIONS, type Ctx } from "./motion";

/** Room for sparks, jumps and slides round the picture, as a share of its size. */
const SPILL = 1;
/** Loops and leaps are shorter on a card. */
const CARD_ROOM = 0.4;
const FRAME_MS = 32;

interface LiveItemProps {
  id: string;
  size: number;
  /** For auras: whose pet stands inside it. */
  kind?: PetKind;
  classic?: ClassicLook | string | null;
}

/** One Store item, alive: moves, reacts and starts over. Sits exactly over its still picture. */
export function LiveItem({ id, size, kind, classic }: LiveItemProps) {
  return slotOf(id) === "aura" ? <AuraOnPet id={id} size={size} kind={kind} classic={classic} /> : <ItemCanvas id={id} size={size} />;
}

function ItemCanvas({ id, size }: { id: string; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const paused = useLoopsPaused();
  const box = size * (1 + SPILL * 2);

  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext("2d");
    const art = ITEM_ART[id];
    if (!canvas || !g || !art) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvas.height = Math.ceil(box * dpr);
    // The still picture is fitted into the square; so is this.
    const [w, h] = [art.width, art.width * art.aspect];
    const scale = (size * dpr) / Math.max(w, h);
    const t0 = performance.now();
    const draw = () => {
      const t = (performance.now() - t0) / 1000;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.setTransform(scale, 0, 0, scale, canvas.width / 2, canvas.height / 2);
      const [x, y] = [(art.pivot[0] - 0.5) * w, (art.pivot[1] - 0.5) * h];
      const scene: ReactElement = FRIEND_KINDS[id]
        ? <Friend id={id} x={x} y={y} w={w} pose={showOff(id, t)} room={CARD_ROOM} />
        : <ItemSprite art={art} motion={MOTIONS[id]} ctx={onItsOwn(id, t)} uid="live" x={x} y={y} w={w} />;
      paintScene(g, scene, { t, scale, reducedMotion: false });
    };
    draw();
    const off = onImagesReady(draw);
    if (paused) return off;
    let raf = 0;
    let last = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < FRAME_MS - 2) return;
      last = now;
      draw();
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      off();
    };
  }, [id, size, box, paused]);

  return <canvas ref={ref} aria-hidden style={{ position: "absolute", left: -size * SPILL, top: -size * SPILL, width: box, height: box, pointerEvents: "none", maxWidth: "none" }} />;
}

/** A worn item off the pet: it reacts, rests a moment, reacts again. */
function onItsOwn(id: string, t: number): Ctx {
  const dur = MOTIONS[id]?.dur ?? 0;
  const q = t % (dur + 1.3);
  return { t: t + 0.6, p: dur > 0 && q < dur ? q / dur : null, dv: 0.35 * Math.sin(t * 1.7), sleep: false, typing: true, status: "reading", held: t % 4 > 2.4, night: false };
}

/** A friend's party piece, then a happy hop, then a breather. */
function showOff(id: string, t: number): FriendPose {
  const play = FRIEND_KINDS[id]!.play;
  const loop = t % (play + 2.6);
  const act = loop < play ? "play" : loop < play + 1.6 ? "jump" : "sit";
  const at = act === "play" ? loop : act === "jump" ? loop - play : loop - play - 1.6;
  const path = FRIEND_KINDS[id]!.path;
  // Flyers circle within the card instead of round a pet.
  const a = path && act === "play" ? (loop / play) * Math.PI * 2 : 0;
  return {
    t,
    x: path ? 1.8 * Math.sin(a) : 0,
    y: path ? -1.2 * Math.sin(a * 2) : 0,
    act,
    p: Math.min(1, at / (act === "play" ? play : act === "jump" ? 1.6 : 1)),
    at,
    face: 1,
    go: path && act === "play" ? 0.8 : 0,
    dist: t * 4,
    lean: 0,
    eye: t % 2.7 < 0.13 ? 0 : 1,
    lookX: Math.sin(t * 1.3),
    lookY: 0.4 * Math.sin(t * 0.9),
    sleepy: 0,
    happy: act === "jump" ? 1 : 0,
    behind: false,
    energy: 0.6,
    status: null,
    typing: false,
    seed: Math.floor(t / (play + 2.6)) % 2 ? 0.3 : 0.8,
  };
}

/** An aura makes no sense without someone in it. */
function AuraOnPet({ id, size, kind, classic }: LiveItemProps) {
  const engine = usePetController({ agentStatus: "idle", effort: "high" });
  useEffect(() => {
    const party = () => engine.perform("cheer");
    const first = window.setTimeout(party, 700);
    const again = window.setInterval(party, 4200);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(again);
    };
  }, [engine]);
  const w = size * 1.12;
  return (
    <span style={{ position: "absolute", left: (size - w) / 2, top: (size - (w * 46) / 52) / 2 }} aria-hidden>
      <LivePet engine={engine} size={w} kind={kind} classic={classic} equipped={[id]} />
    </span>
  );
}
