import { memo, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LivePet, usePetController, type PetKind } from "@cloudy/pet-rig";
import { useAgentSnapshot, isTauri } from "../lib/agents";
import { mainPetFocus } from "../lib/petFocus";
import { useT } from "../lib/i18n";

export const START_MIN = 40;
export const START_MAX = 260;

interface StartSlotProps {
  width: number;
  petKind: PetKind;
  /** File name of the custom image, or "" for the pet. */
  image: string;
  fit: "fill" | "whole";
  reducedMotion: boolean;
  paused: boolean;
  onClick: () => void;
  /** Centre of the slot, physical CSS px in the window. */
  onContextMenu: (x: number, y: number) => void;
  /** False on a side dock: the slot stays square and can't be stretched. */
  resizable: boolean;
  /** Live width while dragging the handle; `done` on release. */
  onResize: (width: number, handleX: number, done: boolean) => void;
}

const MIME: Record<string, string> = { png: "image/png", gif: "image/gif", jpg: "image/jpeg", webp: "image/webp" };

/** Blob URL for the stored start image (GIFs keep animating). */
function useStartImage(name: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!name || !isTauri()) return;
    let alive = true;
    let made: string | null = null;
    invoke<ArrayBuffer>("dock_start_image")
      .then((buf) => {
        if (!alive) return;
        const ext = name.split(".").pop() ?? "png";
        made = URL.createObjectURL(new Blob([buf], { type: MIME[ext] ?? "image/png" }));
        setUrl(made);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [name]);
  return name ? url : null;
}

/**
 * Start button. Shows your pet (reacting to your agents) or your own image or
 * GIF. Drag its right edge to stretch it; the content stays centred.
 */
export const StartSlot = memo(function StartSlot({ width, petKind, image, fit, reducedMotion, paused, onClick, onContextMenu, onResize, resizable }: StartSlotProps) {
  const t = useT();
  const url = useStartImage(image);
  const slotRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; startX: number; startW: number; dir: 1 | -1 } | null>(null);
  const [pressed, setPressed] = useState(false);

  const onHandleDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    // Right to left, the handle sits on the slot's left edge and grows leftwards.
    drag.current = { id: e.pointerId, startX: e.clientX, startW: width, dir: document.documentElement.dir === "rtl" ? -1 : 1 };
  };
  const onHandleMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    // The bar is centred, so the slot grows both ways: double the pointer delta
    // keeps the handle under the cursor.
    const w = Math.round(Math.min(START_MAX, Math.max(START_MIN, d.startW + (e.clientX - d.startX) * 2 * d.dir)));
    onResize(w, e.clientX, false);
  };
  const onHandleUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const w = Math.round(Math.min(START_MAX, Math.max(START_MIN, d.startW + (e.clientX - d.startX) * 2 * d.dir)));
    onResize(w, e.clientX, true);
  };

  return (
    <div
      ref={slotRef}
      className="dock-well relative flex h-9 shrink-0 items-center justify-center overflow-hidden"
      style={{ width, transform: pressed ? "scale(0.96)" : undefined, transition: "transform 160ms var(--d-ease), background-color 280ms var(--d-ease)" }}
    >
      <button
        type="button"
        aria-label={t("start.open")}
        className="absolute inset-0 grid place-items-center outline-none focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
        style={{ borderRadius: 18 }}
        onPointerDown={(e) => e.button === 0 && setPressed(true)}
        onPointerUp={() => setPressed(false)}
        onPointerLeave={() => setPressed(false)}
        onClick={onClick}
        onContextMenu={(e) => {
          e.preventDefault();
          const r = slotRef.current?.getBoundingClientRect();
          onContextMenu(r ? r.left + r.width / 2 : e.clientX, r ? r.top + r.height / 2 : e.clientY);
        }}
      >
        <span className="dock-upright grid h-full w-full place-items-center">
          {url ? (
            <img
              src={url}
              alt=""
              draggable={false}
              className="pointer-events-none h-full w-full"
              style={{ objectFit: fit === "whole" ? "contain" : "cover", borderRadius: 18 }}
            />
          ) : (
            <StartPet paused={paused} kind={petKind} reducedMotion={reducedMotion} />
          )}
        </span>
      </button>
      {/* Stretch handle on the inner edge (right, or left for right-to-left). */}
      {resizable && (
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("start.stretch")}
        aria-valuemin={START_MIN}
        aria-valuemax={START_MAX}
        aria-valuenow={width}
        className="absolute inset-y-0 end-0 w-2.5"
        style={{ cursor: "ew-resize" }}
        onPointerDown={onHandleDown}
        onPointerMove={onHandleMove}
        onPointerUp={onHandleUp}
        onPointerCancel={onHandleUp}
        onDoubleClick={() => onResize(48, 0, true)}
      />
      )}
    </div>
  );
});

function StartPet({ kind, reducedMotion, paused }: { paused: boolean; kind: PetKind; reducedMotion: boolean }) {
  const snapshot = useAgentSnapshot();
  const focus = mainPetFocus(snapshot, kind);
  const engine = usePetController({ agentStatus: focus.status, effort: focus.effort, reducedMotion });
  return <LivePet engine={engine} paused={paused} size={34} portrait kind={kind} title="" />;
}
