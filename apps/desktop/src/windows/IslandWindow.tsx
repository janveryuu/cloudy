import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type WheelEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { Menu } from "@tauri-apps/api/menu";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { AgentsPage } from "../island/AgentsPage";
import { ClockPage } from "../island/ClockPage";
import { CalendarPage } from "../island/CalendarPage";
import { FocusPage } from "../island/FocusPage";
import { MediaPage } from "../island/MediaPage";
import { PermissionPage, usePermissions } from "../island/PermissionPage";
import { MixerPage } from "../island/MixerPage";
import { NotesPage } from "../island/NotesPage";
import { ClipboardPage } from "../island/ClipboardPage";
import { LiveActivity, pickActivity } from "../island/LiveActivity";
import { useAgentSnapshot } from "../lib/agents";
import { useFocus } from "../lib/focus";
import { useMedia } from "../lib/media";
import { useSettings } from "../lib/settings";
import { resolveSkin, skinVars } from "../island/skins";
import { Bot, CalendarDays, Clipboard, Clock, Music, SlidersHorizontal, StickyNote, Timer, type LucideIcon } from "lucide-react";

type Mode = "notch" | "floating";

const WINDOW_W = 480;
const SIZE = {
  bump: { w: 72, h: 7 },
  idle: { w: 180, h: 32 },
  live: { w: 250, h: 34 },
};
const OPEN_W = 460;
const SHELF_H = 30;
/** Each page gets the height it needs; the panel reshapes between them. */
const PAGE_H: Record<string, number> = { clock: 150, calendar: 196, media: 160, focus: 160, agents: 170, notes: 196, clipboard: 186, mixer: 190, ask: 170 };
const MAX_OPEN_H = Math.max(...Object.values(PAGE_H)) + SHELF_H;
const FLOAT_TOP = 10;
const OPEN_DELAY = 90;
const CLOSE_DELAY = 380;
const DRAG_THRESHOLD = 6;
const SPRING = { type: "spring" as const, stiffness: 420, damping: 34, mass: 0.9 };
/** Tight follow while the notch is being stretched by hand. */
const STRETCH = { type: "spring" as const, stiffness: 900, damping: 42 };

const PAGES = ["clock", "calendar", "media", "focus", "agents", "notes", "clipboard", "mixer"] as const;
type Page = (typeof PAGES)[number];
const PAGE_LABEL: Record<Page, string> = { clock: "Clock", calendar: "Calendar", media: "Now playing", focus: "Focus timer", agents: "Agents", notes: "Notes", clipboard: "Clipboard", mixer: "Volume mixer" };
const PAGE_ICON: Record<Page, LucideIcon> = { clock: Clock, calendar: CalendarDays, media: Music, focus: Timer, agents: Bot, notes: StickyNote, clipboard: Clipboard, mixer: SlidersHorizontal };

interface DragPayload {
  stretch: number;
  lean: number;
  floating: boolean;
  home: boolean;
}

interface CursorPayload {
  x: number;
  y: number;
  inside: boolean;
}

/** Dynamic-island hub that lives in the notch or floats freely. */
export function IslandWindow() {
  const snapshot = useAgentSnapshot();
  const [focus] = useFocus();
  const { media, send: sendMedia, error: mediaError } = useMedia();
  const permissions = usePermissions();
  const asking = permissions[0];
  const [mode, setMode] = useState<Mode>(() => readMode());
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pull, setPull] = useState<DragPayload>({ stretch: 0, lean: 0, floating: false, home: false });
  const [settings] = useSettings();
  const systemDark = useSystemDark();
  const skin = resolveSkin(settings["island.color"], systemDark);
  const material = settings["island.material"];
  const [page, setPage] = useState(0);
  const [dir, setDir] = useState(1);
  const shapeRef = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const menuOpen = useRef(false);
  const wheelLock = useRef(0);
  const askingRef = useRef(false);

  const activity = pickActivity(snapshot, focus, media);

  // A permission prompt opens the island and keeps it open until answered.
  const [lastAskId, setLastAskId] = useState<string | null>(null);
  if (asking && asking.id !== lastAskId) {
    setLastAskId(asking.id);
    setOpen(true);
    setHidden(false);
  }
  const current: Page = PAGES[page] ?? "clock";
  const openSize = { w: OPEN_W, h: (asking ? PAGE_H.ask! : PAGE_H[current]!) + (asking ? 0 : SHELF_H) };
  const base = hidden ? SIZE.bump : open ? openSize : activity.kind === "none" ? SIZE.idle : SIZE.live;
  // While the notch is pulled by hand it thins and lengthens like taffy.
  const stretch = !hidden && mode === "notch" ? pull.stretch : 0;
  const size = { w: base.w - stretch * 0.4, h: base.h + stretch };
  const notch = (mode === "notch" && !(dragging && pull.floating)) || (dragging && pull.home);
  const radius = hidden
    ? "0 0 6px 6px"
    : notch
      ? open
        ? "0 0 30px 30px"
        : `0 0 ${18 + stretch * 0.35}px ${18 + stretch * 0.35}px`
      : open
        ? "28px"
        : `${size.h / 2}px`;

  // Report the visible shape as the only clickable region, on every
  // animation frame of the shape.
  const sendShape = useCallback(() => {
    const el = shapeRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = hidden ? 6 : 2;
    void invoke("set_hitboxes", {
      hitboxes: [{ x: r.left - pad, y: Math.max(0, r.top - pad), width: r.width + pad * 2, height: r.height + pad * 2 }],
    }).catch(() => undefined);
  }, [hidden]);
  const frame = useRef(0);
  const scheduleShape = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(sendShape);
  }, [sendShape]);

  useEffect(() => {
    scheduleShape();
    return () => cancelAnimationFrame(frame.current);
  }, [scheduleShape]);


  // Hover to open, leave to close. Cursor events come from the core, so this
  // works while the window ignores the mouse.
  useEffect(() => {
    let openTimer = 0;
    let closeTimer = 0;
    const un = getCurrentWebviewWindow().listen<CursorPayload>("overlay://cursor", ({ payload }) => {
      if (hidden || dragging || menuOpen.current) return;
      if (payload.inside) {
        window.clearTimeout(closeTimer);
        closeTimer = 0;
        if (!openTimer) openTimer = window.setTimeout(() => setOpen(true), OPEN_DELAY);
      } else {
        window.clearTimeout(openTimer);
        openTimer = 0;
        if (!closeTimer)
          closeTimer = window.setTimeout(() => {
            closeTimer = 0;
            // Stay open while the user is typing in a field inside the island.
            const active = document.activeElement;
            const typing =
              document.hasFocus() &&
              active instanceof HTMLElement &&
              (active.tagName === "INPUT" || active.tagName === "TEXTAREA") &&
              shapeRef.current?.contains(active);
            if (!typing && !askingRef.current) setOpen(false);
          }, CLOSE_DELAY);
      }
    });
    return () => {
      window.clearTimeout(openTimer);
      window.clearTimeout(closeTimer);
      void un.then((f) => f());
    };
  }, [hidden, dragging]);

  // Drag runs in the core until the button is released; it streams the
  // stretch, the break-free moment and the home preview back here.
  useEffect(() => {
    const un = getCurrentWebviewWindow().listen<DragPayload>("island://drag", ({ payload }) => setPull(payload));
    return () => void un.then((f) => f());
  }, []);

  const startDrag = async () => {
    setOpen(false);
    setDragging(true);
    const reach = { x: (WINDOW_W - OPEN_W) / 2, y: FLOAT_TOP, width: OPEN_W, height: MAX_OPEN_H };
    const m = await invoke<Mode>("island_drag", { mode, reach }).catch(() => mode);
    setPull({ stretch: 0, lean: 0, floating: false, home: false });
    setMode(m);
    saveMode(m);
    setDragging(false);
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    press.current = { x: e.screenX, y: e.screenY };
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const p = press.current;
    if (!p || dragging) return;
    if (Math.hypot(e.screenX - p.x, e.screenY - p.y) > DRAG_THRESHOLD) {
      press.current = null;
      void startDrag();
    }
  };

  const onPointerUp = () => {
    if (press.current && hidden) setHidden(false);
    press.current = null;
  };

  const onWheel = (e: WheelEvent) => {
    if (!open) return;
    const now = e.timeStamp;
    if (now < wheelLock.current || Math.abs(e.deltaY) < 8) return;
    wheelLock.current = now + 320;
    go(e.deltaY > 0 ? 1 : -1);
  };

  const go = (step: number) => {
    setDir(step);
    setPage((p) => (p + step + PAGES.length) % PAGES.length);
  };

  const onContextMenu = async (e: MouseEvent) => {
    e.preventDefault();
    menuOpen.current = true;
    try {
      const menu = await Menu.new({
        items: [
          {
            id: "hide",
            text: "Hide for now",
            // The top edge swallows it: hiding always tucks it into the notch.
            action: () => {
              setOpen(false);
              setHidden(true);
              if (mode === "floating") void dock();
            },
          },
          ...(mode === "floating"
            ? [{ id: "dock", text: "Back to the notch", action: () => void dock() }]
            : []),
          { id: "settings", text: "Settings", action: () => void invoke("open_window", { label: "lab" }) },
          { item: "Separator" as const },
          { id: "quit", text: "Quit Cloudy", action: () => void invoke("app_quit") },
        ],
      });
      await menu.popup();
    } finally {
      menuOpen.current = false;
    }
  };

  const dock = async () => {
    const m = await invoke<Mode>("island_set_mode", { mode: "notch" }).catch(() => "notch" as Mode);
    setMode(m);
    saveMode(m);
  };

  useEffect(() => {
    askingRef.current = !!asking;
  }, [asking]);

  return (
    <div className="relative h-full w-full select-none" style={{ width: WINDOW_W, ...skinVars(skin, material) }}>
      <motion.div
        ref={shapeRef}
        role="region"
        aria-label="Cloudy island"
        className="absolute overflow-hidden text-[var(--island-text)]"
        initial={false}
        animate={{
          width: size.w,
          height: size.h,
          left: (WINDOW_W - size.w) / 2 + (stretch ? pull.lean : 0),
          top: notch ? 0 : FLOAT_TOP,
          borderRadius: radius,
          boxShadow: notch && !open ? "0 0 0 0 rgba(0,0,0,0)" : "0 18px 40px -14px rgba(0,0,0,0.55)",
        }}
        transition={dragging && !pull.floating ? STRETCH : SPRING}
        onUpdate={scheduleShape}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onWheel={onWheel}
        onContextMenu={onContextMenu}
        style={{
          cursor: hidden ? "pointer" : dragging ? "grabbing" : "default",
          background: "var(--island-sheen), var(--island)",
          transition: "background-color 280ms var(--ease-out)",
        }}
      >
        <span aria-hidden className="pointer-events-none absolute inset-0 z-10 rounded-[inherit] shadow-[inset_0_0_0_1px_var(--island-ring)]" />
        <AnimatePresence initial={false} mode="popLayout">
          {hidden ? null : open ? (
            <motion.div
              key="open"
              className="absolute inset-0 flex flex-col"
              initial={{ opacity: 0, scale: 0.96, filter: "blur(6px)" }}
              animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
              exit={{ opacity: 0, scale: 0.98, filter: "blur(4px)", transition: { duration: 0.12 } }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1], delay: 0.06 }}
            >
              <div className="relative min-w-0 flex-1">
                <AnimatePresence initial={false} mode="popLayout" custom={dir}>
                  <motion.div
                    key={asking ? `ask-${asking.id}` : current}
                    custom={dir}
                    className={`absolute inset-0 px-6 pt-4 ${asking ? "pb-4" : "pb-1.5"}`}
                    initial={{ opacity: 0, y: dir * 18 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: dir * -14, transition: { duration: 0.14 } }}
                    transition={{ type: "spring", stiffness: 520, damping: 40 }}
                  >
                    {asking ? (
                      <PermissionPage request={asking} queued={permissions.length} />
                    ) : (
                      <>
                    {current === "clock" && <ClockPage onSettings={() => void invoke("open_window", { label: "lab" })} />}
                    {current === "calendar" && <CalendarPage />}
                    {current === "media" && <MediaPage media={media} send={sendMedia} error={mediaError} />}
                    {current === "focus" && <FocusPage />}
                    {current === "agents" && <AgentsPage snapshot={snapshot} />}
                    {current === "notes" && <NotesPage />}
                    {current === "clipboard" && <ClipboardPage />}
                    {current === "mixer" && <MixerPage />}
                      </>
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>
              {!asking && (
                <nav aria-label="Island pages" className="flex shrink-0 items-center justify-center gap-1 pb-2" style={{ height: SHELF_H }}>
                  {PAGES.map((p, i) => {
                    const Icon = PAGE_ICON[p];
                    const on = i === page;
                    return (
                      <button
                        key={p}
                        type="button"
                        title={PAGE_LABEL[p]}
                        aria-label={PAGE_LABEL[p]}
                        aria-current={on ? "page" : undefined}
                        onClick={() => {
                          setDir(i > page ? 1 : -1);
                          setPage(i);
                        }}
                        className={`relative grid h-[22px] w-8 place-items-center rounded-full transition-[color,background-color,transform] duration-150 active:scale-90 ${
                          on ? "bg-fg/[0.12] text-fg" : "text-[var(--island-muted)] hover:bg-fg/[0.07] hover:text-fg"
                        }`}
                      >
                        <Icon size={13} strokeWidth={2.2} aria-hidden />
                      </button>
                    );
                  })}
                </nav>
              )}
            </motion.div>
          ) : (
            <motion.div
              key={`pill-${activity.kind}`}
              className="absolute inset-0"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ duration: 0.2, delay: 0.08 }}
            >
              <LiveActivity activity={activity} />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}

const MODE_KEY = "cloudy.island.mode";

function readMode(): Mode {
  try {
    return localStorage.getItem(MODE_KEY) === "floating" ? "floating" : "notch";
  } catch {
    return "notch";
  }
}

function saveMode(m: Mode) {
  try {
    localStorage.setItem(MODE_KEY, m);
  } catch {
    // non-fatal
  }
}

/** Windows light/dark, for the Auto island colour. */
function useSystemDark() {
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dark;
}
