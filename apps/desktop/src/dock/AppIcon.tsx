import { memo, useEffect, useState } from "react";
import { motion, useAnimationControls } from "motion/react";
import type { DockApp } from "./useDock";
import { useIcon } from "./useDock";
import { useT } from "../lib/i18n";

interface AppIconProps {
  app: DockApp;
  reducedMotion: boolean;
  onActivate: (app: DockApp, rect: DOMRect) => void;
  /** Icon centre, physical CSS px in the window. */
  onContextMenu: (app: DockApp, x: number, y: number) => void;
  onHover: (app: DockApp | null, x: number, y: number) => void;
}

/** Icon size inside a 40px hit target, like the reference: crisp, not huge. */
const ICON = 28;

/**
 * One app on the dock: icon, running dot (wider when focused), hover wash,
 * press squish, and a gentle hop while a launched app is starting.
 */
export const AppIcon = memo(function AppIcon({ app, reducedMotion, onActivate, onContextMenu, onHover }: AppIconProps) {
  const icon = useIcon(app.icon);
  const hop = useAnimationControls();
  const [launching, setLaunching] = useState(false);

  // Stop hopping as soon as the app shows a window (or after 8 s).
  if (launching && app.running) setLaunching(false);
  useEffect(() => {
    if (!launching || reducedMotion) return;
    let alive = true;
    const run = async () => {
      const until = Date.now() + 8000;
      while (alive && Date.now() < until) {
        await hop.start({ y: [0, -7, 0], transition: { duration: 0.62, ease: [0.33, 0, 0.2, 1] } });
      }
      if (alive) setLaunching(false);
    };
    void run();
    return () => {
      alive = false;
      hop.stop();
      void hop.start({ y: 0, transition: { type: "spring", stiffness: 500, damping: 30 } });
    };
  }, [launching, reducedMotion, hop]);

  const t = useT();
  const label = app.windows.length > 1 ? t("app.windows", { name: app.name, n: app.windows.length }) : app.name;

  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={app.active}
      data-app-id={app.id}
      className="dock-item w-10"
      onClick={(e) => {
        if (!app.running) setLaunching(true);
        onActivate(app, e.currentTarget.getBoundingClientRect());
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        onContextMenu(app, r.left + r.width / 2, r.top + r.height / 2);
      }}
      onPointerEnter={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onHover(app, r.left + r.width / 2, r.top + r.height / 2);
      }}
      onPointerLeave={() => onHover(null, 0, 0)}
    >
      {/* Magnification moves this layer (DockWindow writes its transform); the press squish stays inside it. */}
      <span data-mag className="grid place-items-center" style={{ transformOrigin: "50% 100%" }}>
      <motion.span className="grid place-items-center" animate={hop} whileTap={reducedMotion ? undefined : { scale: 0.86 }} transition={{ type: "spring", stiffness: 600, damping: 28 }}>
        {icon ? (
          <img src={icon} alt="" width={ICON} height={ICON} draggable={false} className="dock-upright pointer-events-none block" style={{ width: ICON, height: ICON }} />
        ) : icon === null ? (
          <span className="dock-upright grid place-items-center rounded-[8px] text-[13px] font-bold" style={{ width: ICON, height: ICON, background: "var(--d-well)" }}>
            {app.name.slice(0, 1).toUpperCase()}
          </span>
        ) : (
          <span className="dock-skeleton block" style={{ width: ICON, height: ICON }} />
        )}
      </motion.span>
      </span>
      <motion.span
        aria-hidden
        className="absolute bottom-[1px] left-1/2 h-[3px] rounded-full"
        style={{ x: "-50%", background: app.active ? "var(--d-text)" : "var(--d-muted)" }}
        initial={false}
        animate={{ width: app.active ? 14 : app.running ? 4 : 0, opacity: app.running ? (app.active ? 0.9 : 0.7) : 0 }}
        transition={{ type: "spring", stiffness: 520, damping: 34 }}
      />
    </button>
  );
});
