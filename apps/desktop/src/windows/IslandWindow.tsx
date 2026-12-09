import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type WheelEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { Menu } from "@tauri-apps/api/menu";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { AgentsPage } from "../island/AgentsPage";
import { ClockPage } from "../island/ClockPage";
import { FocusPage } from "../island/FocusPage";
import { MediaPage } from "../island/MediaPage";
import { PermissionPage, usePermissions } from "../island/PermissionPage";
import { MixerPage } from "../island/MixerPage";
import { NotesPage } from "../island/NotesPage";
import { ClipboardPage } from "../island/ClipboardPage";
import { ShelfPage, useShelf } from "../island/ShelfPage";
import { useIslandLive, type Privacy } from "../island/live";
import { LiveActivity, pickActivity } from "../island/LiveActivity";
import { useAgentSnapshot } from "../lib/agents";
import { useFocus } from "../lib/focus";
import { useMedia } from "../lib/media";
import { useSettings, type IslandColor } from "../lib/settings";
import { ISLAND_MATERIALS, ISLAND_SKINS, resolveLook, skinVars } from "../island/skins";
import { useLiveGlass } from "../island/useLiveGlass";
import { Bot, Clipboard, Clock, Inbox, Music, SlidersHorizontal, StickyNote, Timer, type LucideIcon } from "lucide-react";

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
const PAGE_H: Record<string, number> = { clock: 150, media: 160, focus: 160, agents: 170, notes: 196, clipboard: 186, shelf: 170, mixer: 190, ask: 170 };
const FLOAT_TOP = 10;
const OPEN_DELAY = 90;
const CLOSE_DELAY = 380;
const DRAG_THRESHOLD = 6;
const NO_DRAG = "button, a, input, textarea, select, [contenteditable], [role=slider], [role=listbox], [data-no-drag]";
const SPRING = { type: "spring" as const, stiffness: 420, damping: 34, mass: 0.9 };
/** Tight follow while the notch is being stretched by hand. */
const STRETCH = { type: "spring" as const, stiffness: 900, damping: 42 };

const PAGES = ["clock", "media", "focus", "agents", "notes", "clipboard", "shelf", "mixer"] as const;
type Page = (typeof PAGES)[number];
const PAGE_LABEL: Record<Page, string> = { clock: "Clock", media: "Now playing", focus: "Focus timer", agents: "Agents", notes: "Notes", clipboard: "Clipboard", shelf: "Shelf", mixer: "Volume mixer" };
const PAGE_ICON: Record<Page, LucideIcon> = { clock: Clock, media: Music, focus: Timer, agents: Bot, notes: StickyNote, clipboard: Clipboard, shelf: Inbox, mixer: SlidersHorizontal };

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
  const [settings, setSetting] = useSettings();
  const systemDark = useSystemDark();
  const { skin, material } = resolveLook(settings["island.color"], settings["island.material"], systemDark, settings["dock.theme"]);
  const glassRef = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState(0);
  const [dir, setDir] = useState(1);
  const shapeRef = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const menuOpen = useRef(false);
  const wheelLock = useRef(0);
  const askingRef = useRef(false);
  const hoverOpen = useRef<() => void>(() => undefined);

  const live = useIslandLive();
  const shelf = useShelf();
  const [dropping, setDropping] = useState(false);
  const activity = pickActivity(snapshot, focus, media, live.flash);
  const pet = settings["island.pet"] === "1" ? { kind: settings["pet.main"], classic: settings["pet.classic"] } : null;
  const glass = material === "glass";
  useLiveGlass(glass && !hidden, glassRef);

  // The core always starts in the notch; put a floating island back in its lane.
  useEffect(() => {
    if (readMode() === "floating") void invoke("island_set_mode", { mode: "floating" }).catch(() => undefined);
  }, []);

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
    // Keep the live glass lined up with the screen while the shape moves.
    if (glassRef.current) glassRef.current.style.transform = `translate(${-r.left}px, ${-r.top}px)`;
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
        if (!openTimer) openTimer = window.setTimeout(() => hoverOpen.current(), OPEN_DELAY);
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

  // Files dragged onto the island open the shelf; dropping keeps them there.
  const addToShelf = shelf.add;
  useEffect(() => {
    const un = getCurrentWebviewWindow().onDragDropEvent(({ payload }) => {
      if (payload.type === "enter") {
        setDropping(true);
        setHidden(false);
        setOpen(true);
        setPage(PAGES.indexOf("shelf"));
      } else if (payload.type === "drop") {
        setDropping(false);
        addToShelf(payload.paths);
      } else if (payload.type === "leave") {
        setDropping(false);
      }
    });
    return () => void un.then((f) => f());
  }, [addToShelf]);

  // Opening the island during a "downloaded" flash puts the file on the shelf, ready to drag.
  const { flash, dismiss } = live;
  useEffect(() => {
    hoverOpen.current = () => {
      if (flash?.kind === "download") {
        addToShelf([flash.path]);
        setPage(PAGES.indexOf("shelf"));
        dismiss();
      }
      setOpen(true);
    };
  }, [flash, dismiss, addToShelf]);

  // Drag runs in the core until the button is released; it streams the
  // stretch, the break-free moment and the home preview back here.
  useEffect(() => {
    const un = getCurrentWebviewWindow().listen<DragPayload>("island://drag", ({ payload }) => setPull(payload));
    return () => void un.then((f) => f());
  }, []);

  const startDrag = async () => {
    setOpen(false);
    setDragging(true);
    const m = await invoke<Mode>("island_drag", { mode }).catch(() => mode);
    setPull({ stretch: 0, lean: 0, floating: false, home: false });
    setMode(m);
    saveMode(m);
    setDragging(false);
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    // Controls own their presses: a volume bar, seek bar or text never moves the island.
    if (e.button !== 0 || (e.target as HTMLElement).closest(NO_DRAG)) return;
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
          {
            text: "Look",
            items: [
              ...[
                { id: "auto", label: "Auto (light or dark)" },
                { id: "dock", label: "Match the dock" },
              ].map((c) => ({
                id: `color-${c.id}`,
                text: c.label,
                checked: settings["island.color"] === c.id,
                action: () => setSetting("island.color", c.id as IslandColor),
              })),
              { item: "Separator" as const },
              ...ISLAND_SKINS.map((c) => ({
                id: `color-${c.id}`,
                text: c.label,
                checked: settings["island.color"] === c.id,
                action: () => setSetting("island.color", c.id),
              })),
              { item: "Separator" as const },
              ...ISLAND_MATERIALS.map((m) => ({
                id: `material-${m.id}`,
                text: m.label,
                checked: settings["island.material"] === m.id,
                action: () => setSetting("island.material", m.id),
              })),
            ],
          },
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
          background: glass ? "transparent" : "var(--island-sheen), var(--island)",
          transition: "background-color 280ms var(--ease-out)",
        }}
      >
        {glass && (
          <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
            <canvas
              ref={glassRef}
              className="absolute left-0 top-0 origin-top-left"
              style={{ width: WINDOW_W, height: window.innerHeight, filter: "blur(16px) saturate(1.8)" }}
            />
            <span className="absolute inset-0 bg-[var(--island-veil)]" />
            <span className="absolute inset-0" style={{ background: "var(--island-sheen), var(--island)" }} />
          </span>
        )}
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
                    {current === "media" && <MediaPage media={media} send={sendMedia} error={mediaError} />}
                    {current === "focus" && <FocusPage />}
                    {current === "agents" && <AgentsPage snapshot={snapshot} />}
                    {current === "notes" && <NotesPage />}
                    {current === "clipboard" && <ClipboardPage />}
                    {current === "shelf" && <ShelfPage shelf={shelf} dropping={dropping} />}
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
              <LiveActivity activity={activity} pet={pet} />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
      {!hidden && live.privacy && (
        <PrivacyDots
          privacy={live.privacy}
          left={(WINDOW_W + size.w) / 2 + (stretch ? pull.lean : 0) + 6}
          top={(notch ? 0 : FLOAT_TOP) + Math.min(size.h, 34) / 2 - 3}
        />
      )}
    </div>
  );
}

/** Orange = a microphone is on, green = a camera is on. Sits just outside the island's right edge. */
function PrivacyDots({ privacy, left, top }: { privacy: Privacy; left: number; top: number }) {
  const dots = [
    ...(privacy.camera.length ? [{ id: "camera", color: "#30d158", who: privacy.camera, what: "camera" }] : []),
    ...(privacy.mic.length ? [{ id: "mic", color: "#ff9f0a", who: privacy.mic, what: "microphone" }] : []),
  ];
  return (
    <motion.div
      className="pointer-events-none absolute flex gap-1"
      initial={false}
      animate={{ left, top }}
      transition={SPRING}
      role="status"
      aria-label={dots.map((d) => `${d.who.join(", ")} using your ${d.what}`).join(". ") || undefined}
    >
      <AnimatePresence>
        {dots.map((d) => (
          <motion.span
            key={d.id}
            className="h-1.5 w-1.5 rounded-full"
            style={{ background: d.color, boxShadow: `0 0 6px ${d.color}` }}
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 500, damping: 24 }}
          />
        ))}
      </AnimatePresence>
    </motion.div>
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
