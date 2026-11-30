import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CloudyPet, usePetEngine, type AgentStatus, type Effort } from "@cloudy/pet-rig";

const PET_SIZE = 220;
/** Pet body bounds in viewBox units (viewBox is -26 -30 52 46). */
const BODY = { x0: -11, x1: 11, y0: -12, y1: 9 };
const VB = { x: -26, y: -30, w: 52, h: 46 };
const DRAG_THRESHOLD = 4;
const DRAG_IDLE_MS = 160;

interface CursorPayload {
  x: number;
  y: number;
  inside: boolean;
}

/** Transparent always-on-top window that hosts the pet on the desktop. */
export function PetWindow() {
  const [agentStatus] = useState<AgentStatus>("idle");
  const [effort] = useState<Effort>("medium");
  const { pose, engine } = usePetEngine({ agentStatus, effort });
  const svgWrap = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);

  // Report the pet's hitbox so the core can make the rest click-through.
  useEffect(() => {
    const send = () => {
      const el = svgWrap.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const sx = r.width / VB.w;
      const sy = r.height / VB.h;
      void invoke("set_pet_hitbox", {
        hitbox: {
          x: r.left + (BODY.x0 - VB.x) * sx,
          y: r.top + (BODY.y0 - VB.y) * sy,
          width: (BODY.x1 - BODY.x0) * sx,
          height: (BODY.y1 - BODY.y0) * sy,
        },
      }).catch(() => undefined);
    };
    send();
    window.addEventListener("resize", send);
    return () => window.removeEventListener("resize", send);
  }, []);

  // Eyes follow the cursor anywhere on screen; hovering strokes count as pats.
  useEffect(() => {
    let lastX: number | null = null;
    const un = listen<CursorPayload>("pet://cursor", ({ payload }) => {
      const el = svgWrap.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      engine.look((payload.x - (r.left + r.width / 2)) / 400, (payload.y - (r.top + r.height / 2)) / 400);
      if (payload.inside && !press.current) {
        if (lastX !== null) engine.stroke(payload.x - lastX);
        lastX = payload.x;
      } else {
        lastX = null;
      }
    });
    return () => {
      void un.then((f) => f());
    };
  }, [engine]);

  // Native window drag: velocity comes from window move events.
  useEffect(() => {
    const win = getCurrentWindow();
    let lastX: number | null = null;
    let lastT = 0;
    let idleTimer = 0;
    const un = win.onMoved(({ payload }) => {
      if (!press.current?.dragging) return;
      const now = performance.now();
      if (lastX !== null) {
        const dt = Math.max(1, now - lastT) / 1000;
        engine.dragMove((payload.x - lastX) / window.devicePixelRatio / dt);
      }
      lastX = payload.x;
      lastT = now;
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        if (press.current?.dragging) {
          press.current = null;
          lastX = null;
          engine.dragEnd();
        }
      }, DRAG_IDLE_MS);
    });
    return () => {
      window.clearTimeout(idleTimer);
      void un.then((f) => f());
    };
  }, [engine]);

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    press.current = { x: e.screenX, y: e.screenY, dragging: false };
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const p = press.current;
    if (!p || p.dragging) return;
    if (Math.hypot(e.screenX - p.x, e.screenY - p.y) > DRAG_THRESHOLD) {
      p.dragging = true;
      engine.dragStart();
      void getCurrentWindow().startDragging();
    }
  };

  const onPointerUp = () => {
    const p = press.current;
    if (p && !p.dragging) {
      press.current = null;
      engine.poke();
    }
  };

  return (
    <div className="flex h-full w-full items-end justify-center">
      <div
        ref={svgWrap}
        className="cursor-grab touch-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        <CloudyPet pose={pose} size={PET_SIZE} />
      </div>
    </div>
  );
}
