import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { motion, useAnimationControls } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { ArrowDownToLine, Music2, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import "./dock.css";
import { useLivePosition, useMedia } from "../lib/media";
import { isTauri } from "../lib/agents";
import { useT } from "../lib/i18n";
import { useArtTint } from "./Widgets";
import { tintToBase } from "./themes";

/** Card position inside the window (matches player.rs). */
const CARD = { x: 12, y: 12, w: 300, h: 64 };

/**
 * The music player, detached from the dock. Drag it anywhere; drop it on the
 * dock to put it back. Tinted from the cover art, like the dock pill.
 */
export function MiniPlayerWindow() {
  const t = useT();
  const { media, send } = useMedia();
  const pos = useLivePosition(media);
  const tint = useArtTint(media.artwork);
  const base = tintToBase(tint);
  const controls = useAnimationControls();
  const [overDock, setOverDock] = useState(false);
  const [hover, setHover] = useState(false);
  const shown = useRef(false);

  // Only the card is clickable; the rest of the window lets clicks through.
  useEffect(() => {
    if (!isTauri()) return;
    void invoke("set_hitboxes", { hitboxes: [{ x: CARD.x, y: CARD.y, width: CARD.w, height: CARD.h }] }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    const w = getCurrentWebviewWindow();
    const subs = [
      w.listen("miniplayer://enter", () => {
        shown.current = true;
        controls.set({ scale: 0.9, opacity: 0 });
        void controls.start({ scale: 1, opacity: 1, transition: { type: "spring", stiffness: 520, damping: 32 } });
      }),
      w.listen("miniplayer://leave", () => {
        shown.current = false;
        void controls.start({ scale: 0.86, opacity: 0, transition: { duration: 0.14 } });
      }),
      w.listen<boolean>("miniplayer://over-dock", ({ payload }) => setOverDock(payload)),
    ];
    return () => subs.forEach((p) => void p.then((f) => f()));
  }, [controls]);

  // Hide while nothing plays; come back when music starts again.
  useEffect(() => {
    if (!isTauri()) return;
    void invoke("miniplayer_set_visible", { visible: media.available }).catch(() => undefined);
    if (media.available) void controls.start({ scale: 1, opacity: 1, transition: { type: "spring", stiffness: 520, damping: 32 } });
  }, [media.available, controls]);

  const onDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    void invoke("miniplayer_drag_start").catch(() => undefined);
  }, []);

  const progress = media.durationMs > 0 ? Math.min(1, pos / media.durationMs) : 0;
  const subtitle = media.artist || media.album || media.app;

  return (
    <div className="dock-root" style={{ position: "relative" }}>
      <motion.div
        animate={controls}
        initial={{ scale: 1, opacity: 1 }}
        className="absolute flex items-center gap-3 overflow-hidden rounded-[18px] ps-2.5 pe-2 text-white"
        style={{
          left: CARD.x,
          top: CARD.y,
          width: CARD.w,
          height: CARD.h,
          background: base,
          boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.16), 0 14px 30px -12px rgb(0 0 0 / 0.55), 0 2px 6px -2px rgb(0 0 0 / 0.3)",
          transformOrigin: "50% 100%",
          cursor: "grab",
        }}
        onPointerDown={onDown}
        onPointerEnter={() => setHover(true)}
        onPointerLeave={() => setHover(false)}
        role="group"
        aria-label={t("player.label")}
      >
        {media.artwork && (
          <img
            src={media.artwork}
            alt=""
            aria-hidden
            draggable={false}
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-60"
            style={{ filter: "blur(18px) saturate(1.35)", transform: "scale(1.6)" }}
          />
        )}
        <div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: `linear-gradient(90deg, ${base} 10%, rgb(0 0 0 / 0.1) 75%, rgb(0 0 0 / 0.25))` }} />
        <motion.div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-[18px]"
          animate={{ boxShadow: overDock ? "inset 0 0 0 2px rgb(255 255 255 / 0.85)" : "inset 0 0 0 0px rgb(255 255 255 / 0)" }}
          transition={{ duration: 0.15 }}
        />

        <span className="relative grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-[11px] bg-white/15 shadow-[0_2px_8px_rgb(0_0_0/0.35)]">
          {media.artwork ? <img src={media.artwork} alt="" draggable={false} className="pointer-events-none h-full w-full object-cover" /> : <Music2 size={18} aria-hidden />}
        </span>

        <div className="relative min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-[17px]" title={media.title}>
            {overDock ? t("player.dropToDock") : media.title || t("player.unknown")}
          </p>
          <p className="truncate text-[11px] leading-[14px] text-white/75">{overDock ? "" : subtitle}</p>
          <div aria-hidden className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-white/20">
            <div className="h-full rounded-full bg-white/90" style={{ width: `${progress * 100}%`, transition: "width 500ms linear" }} />
          </div>
        </div>

        <div className="relative flex shrink-0 items-center gap-0.5">
          <Round label={t("player.previous")} onClick={() => send({ type: "previous" })}>
            <SkipBack size={14} fill="currentColor" strokeWidth={0} aria-hidden />
          </Round>
          <button
            type="button"
            aria-label={media.playing ? t("player.pause") : t("player.play")}
            onClick={() => send({ type: "toggle" })}
            className="grid h-8 w-8 place-items-center rounded-full bg-white text-[#15171c] outline-none transition-transform active:scale-90 focus-visible:shadow-[0_0_0_2px_white]"
          >
            {media.playing ? <Pause size={13} fill="currentColor" strokeWidth={0} aria-hidden /> : <Play size={13} fill="currentColor" strokeWidth={0} className="translate-x-[1px]" aria-hidden />}
          </button>
          <Round label={t("player.next")} onClick={() => send({ type: "next" })}>
            <SkipForward size={14} fill="currentColor" strokeWidth={0} aria-hidden />
          </Round>
        </div>

        <motion.button
          type="button"
          aria-label={t("player.backToDock")}
          title={t("player.backToDock")}
          onClick={() => void invoke("miniplayer_redock")}
          className="absolute left-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-black/35 text-white outline-none focus-visible:opacity-100"
          initial={false}
          animate={{ opacity: hover && !overDock ? 1 : 0, scale: hover ? 1 : 0.8 }}
          transition={{ duration: 0.14 }}
        >
          <ArrowDownToLine size={11} aria-hidden />
        </motion.button>
      </motion.div>
    </div>
  );
}

function Round({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="grid h-7 w-7 place-items-center rounded-full text-white/90 outline-none transition-[transform,background-color] hover:bg-white/15 active:scale-90 focus-visible:shadow-[0_0_0_2px_white]"
    >
      {children}
    </button>
  );
}
