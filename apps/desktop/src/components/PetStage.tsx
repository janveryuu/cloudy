import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { CloudyPet, lookFor, usePetEngine, type AgentStatus, type Effort, type LabAction, type PetKind } from "@cloudy/pet-rig";
import { dragLimits } from "../lib/petBounds";

interface PetStageProps {
  agentStatus: AgentStatus;
  effort: Effort;
  reducedMotion: boolean;
  size?: number;
  /** Listen for keys and wheel on the whole window (the browser lab). */
  captureGlobalInput?: boolean;
  equipped?: readonly string[];
  kind?: PetKind;
  classic?: string;
  /** Pet Lab: hold one action on. */
  lab?: LabAction | null;
}

const DRAG_THRESHOLD = 4;

/**
 * Hosts a pet inside a bounded stage and turns pointer, key and wheel events
 * into engine input. In the desktop build the same events arrive from the
 * Rust core instead (counts only, never key identities).
 */
export function PetStage({ agentStatus, effort, reducedMotion, size = 220, captureGlobalInput = true, equipped, kind, classic, lab = null }: PetStageProps) {
  const { pose, engine } = usePetEngine({ agentStatus, effort, reducedMotion });
  useEffect(() => engine.setLab(lab), [engine, lab]);
  const stageRef = useRef<HTMLDivElement>(null);
  const petRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{
    id: number;
    startX: number;
    startY: number;
    offX: number;
    offY: number;
    lastX: number;
    lastY: number;
    lastT: number;
    moved: boolean;
  } | null>(null);
  const lastHoverX = useRef<number | null>(null);

  useEffect(() => {
    if (!captureGlobalInput) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      engine.key();
    };
    const onWheel = (e: WheelEvent) => engine.scroll(e.deltaY);
    const onMove = (e: PointerEvent) => {
      const el = petRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      engine.look((e.clientX - cx) / 300, (e.clientY - cy) / 300);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("pointermove", onMove);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("pointermove", onMove);
    };
  }, [engine, captureGlobalInput]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    const pet = petRef.current;
    if (!stage || !pet || e.button !== 0) return;
    const sr = stage.getBoundingClientRect();
    const pr = pet.getBoundingClientRect();
    pet.setPointerCapture(e.pointerId);
    drag.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offX: e.clientX - pr.left + sr.left,
      offY: e.clientY - pr.top + sr.top,
      lastX: e.clientX,
      lastY: e.clientY,
      lastT: performance.now(),
      moved: false,
    };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) {
      // Hovering without a button held: strokes count as pats.
      if (lastHoverX.current !== null) engine.stroke(e.clientX - lastHoverX.current);
      lastHoverX.current = e.clientX;
      return;
    }
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > DRAG_THRESHOLD) {
      d.moved = true;
      setDragging(true);
      engine.dragStart();
    }
    if (!d.moved) return;
    const stage = stageRef.current;
    const pet = petRef.current;
    if (!stage || !pet) return;
    const sr = stage.getBoundingClientRect();
    const lim = dragLimits(lookFor(kind ?? "cloudy", classic), { w: pet.offsetWidth, h: pet.offsetHeight }, { w: sr.width, h: sr.height });
    const x = clamp(e.clientX - d.offX, lim.minX, lim.maxX);
    const y = clamp(e.clientY - d.offY, lim.minY, lim.maxY);
    setPos({ x, y });
    const now = performance.now();
    const dt = Math.max(1, now - d.lastT) / 1000;
    engine.dragMove((e.clientX - d.lastX) / dt, (e.clientY - d.lastY) / dt);
    d.lastX = e.clientX;
    d.lastY = e.clientY;
    d.lastT = now;
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.moved) {
      setDragging(false);
      engine.dragEnd();
      // Settle back onto the floor.
      setPos((p) => (p ? { x: p.x, y: floorY() } : p));
    } else {
      engine.poke();
    }
  };

  const floorY = () => {
    const stage = stageRef.current;
    const pet = petRef.current;
    if (!stage || !pet) return 0;
    return stage.clientHeight - pet.offsetHeight;
  };

  return (
    <div ref={stageRef} className="relative h-full w-full select-none">
      <div
        ref={petRef}
        className="absolute cursor-grab touch-none active:cursor-grabbing"
        style={
          pos
            ? {
                left: pos.x,
                top: pos.y,
                transition: dragging ? "none" : "top 520ms cubic-bezier(0.34, 1.4, 0.5, 1)",
              }
            : { left: "50%", bottom: 0, transform: "translateX(-50%)" }
        }
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => (lastHoverX.current = null)}
      >
        <CloudyPet pose={pose} size={size} equipped={equipped} kind={kind} classic={classic} />
      </div>
    </div>
  );
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
