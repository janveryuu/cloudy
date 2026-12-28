import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type WheelEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { AgentsPage } from "../island/AgentsPage";
import { ClockPage } from "../island/ClockPage";
import { CalendarPage } from "../island/CalendarPage";
import { FocusPage } from "../island/FocusPage";
import { MediaPage } from "../island/MediaPage";
import { PermissionPage, usePermissions } from "../island/PermissionPage";
import { MixerPage } from "../island/MixerPage";
import { ControlsPage } from "../island/ControlsPage";
import { WeatherPage } from "../island/WeatherPage";
import { GameHud, GamePage } from "../island/GamePage";
import { useGameMode } from "../lib/gamemode";
import { PEEK_IDLE, peekStep, type PeekState } from "../island/dragPeek";
import { inQuietHours } from "../island/popups";
import * as sizes from "../island/sizes";
import { notchBottom, shoulderRadius } from "../island/notch";
import { NotesPage } from "../island/NotesPage";
import { ClipboardPage } from "../island/ClipboardPage";
import { ShelfPage, useShelf } from "../island/ShelfPage";
import { useIslandLive, type Privacy } from "../island/live";
import { LiveActivity } from "../island/LiveActivity";
import { pickActivity } from "../island/activity";
import { useAgentSnapshot } from "../lib/agents";
import { useFocus } from "../lib/focus";
import { useMedia } from "../lib/media";
import { useLyricIndex, useLyrics } from "../lib/lyrics";
import { useSettings } from "../lib/settings";
import { resolveLook, skinVars } from "../island/skins";
import { SettingsPage } from "../island/SettingsPage";
import { useLiveGlass } from "../island/useLiveGlass";
import { Bot, CalendarDays, Clipboard, Clock, Inbox, Music, Settings2, SlidersHorizontal, StickyNote, Timer, ToggleRight, CloudSun, Gamepad2, type LucideIcon } from "lucide-react";

type Mode = "notch" | "floating";

const { WINDOW_W, SIZE, SHELF_H, FLOAT_TOP, OPEN_DELAY, CLOSE_DELAY, DRAG_THRESHOLD, PAGES, PAGE_LABEL, openSize, restSize } = sizes;
type Page = sizes.Page;

const NO_DRAG = "button, a, input, textarea, select, [contenteditable], [role=slider], [role=listbox], [data-no-drag]";
const SPRING = { type: "spring" as const, ...sizes.SPRING };
const STRETCH = { type: "spring" as const, ...sizes.STRETCH };

const PAGE_ICON: Record<Page, LucideIcon> = { clock: Clock, controls: ToggleRight, weather: CloudSun, game: Gamepad2, calendar: CalendarDays, media: Music, focus: Timer, agents: Bot, notes: StickyNote, clipboard: Clipboard, shelf: Inbox, mixer: SlidersHorizontal, settings: Settings2 };

/** This page only opens over the island the core draws, and goes back to sleep when it folds up (src-tauri/src/island_panel.rs). */
const PANEL = new URLSearchParams(window.location.search).has("panel");
/** How long folding up takes to look finished. */
const FOLD_MS = 420;

interface PanelRequest {
  page: Page;
  shelf: string[];
  dropping: boolean;
  count: number;
  floating: boolean;
}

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
  /** Left button held. */
  down?: boolean;
}

/** Dynamic-island hub that lives in the notch or floats freely. */
export function IslandWindow() {
  const snapshot = useAgentSnapshot();
  const [focus] = useFocus();
  const { media: realMedia, send: sendMedia, error: mediaError } = useMedia();
  // Dev builds only: scripted checks can stand in a song (see __island.mock).
  const [mockMedia, setMockMedia] = useState<typeof realMedia | null>(null);
  const media = (import.meta.env.DEV && mockMedia) || realMedia;
  const permissions = usePermissions();
  const asking = permissions[0];
  const [mode, setMode] = useState<Mode>(() => readMode());
  const [open, setOpen] = useState(false);
  /** asleep: the core draws the island. ready: open behind it, waiting to be shown. up: this page is the island. */
  const [stage, setStage] = useState<"asleep" | "ready" | "up">(PANEL ? "asleep" : "up");
  const awake = useRef(!PANEL);
  const inside = useRef(false);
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
  const wheelLock = useRef(0);
  const askingRef = useRef(false);
  const hoverOpen = useRef<() => void>(() => undefined);

  const quietHour = useHour();
  const game = useGameMode();
  const gameActive = game.active;
  /** Mid-game, pointing at the island must never open it (Ctrl+Alt+G does). */
  const gameRef = useRef(false);
  // Do not disturb, quiet hours or a game: only urgent popups (the rest wait for a digest).
  const quiet =
    settings["dock.dnd"] === "1" || gameActive || inQuietHours(settings["quiet.enabled"] === "1", Number(settings["quiet.from"]), Number(settings["quiet.to"]), quietHour);
  const live = useIslandLive(quiet);
  const shelf = useShelf();
  const [dropping, setDropping] = useState(false);
  const [dropCount, setDropCount] = useState(0);
  // Dev builds only: scripted checks can quiet the agents to see the resting pill.
  const [devQuiet, setDevQuiet] = useState(false);
  const activity = pickActivity(import.meta.env.DEV && devQuiet ? { ...snapshot, focus: [], sessions: [] } : snapshot, focus, media, live.popup);
  const lyricsOn = settings["island.lyrics"] === "1";
  const { lyrics, status: lyricsStatus } = useLyrics(media, lyricsOn);
  const lyricIndex = useLyricIndex(activity.kind === "music" ? lyrics?.synced : null, media);
  const lyricLine = activity.kind === "music" && lyricIndex >= 0 ? (lyrics?.synced[lyricIndex]?.text ?? null) : null;
  const showLyricPill = activity.kind === "music" && !!lyrics?.synced.length;
  const popup = activity.kind === "popup" ? activity.popup : null;
  /** A medium or large popup is up: pointing at it pauses it instead of opening the island. */
  const reading = !!popup && popup.size !== "compact";
  const readingRef = useRef(false);
  const pausePopup = live.setPaused;
  const pet = settings["island.pet"] === "1" ? { kind: settings["pet.main"], classic: settings["pet.classic"] } : null;
  const glass = material === "glass";
  useLiveGlass(glass && !hidden && stage === "up", glassRef);

  // The core always starts in the notch; put a floating island back in its lane.
  useEffect(() => {
    if (!PANEL && readMode() === "floating") void invoke("island_set_mode", { mode: "floating" }).catch(() => undefined);
  }, []);

  // A permission prompt opens the island and keeps it open until answered.
  const [lastAskId, setLastAskId] = useState<string | null>(null);
  if (asking && asking.id !== lastAskId) {
    setLastAskId(asking.id);
    // Asleep: the core opens this page for it.
    if (stage !== "asleep") {
      setOpen(true);
      setHidden(false);
    }
  }
  const current: Page = PAGES[page] ?? "clock";
  const showHud = gameActive && !(popup && popup.priority === 2);
  const base = hidden ? SIZE.bump : open ? openSize(current, media.available && !!media.title, !!asking) : restSize(activity, showHud, showLyricPill);
  // While the notch is pulled by hand it thins and lengthens like taffy.
  const stretch = !hidden && mode === "notch" ? pull.stretch : 0;
  const size = { w: base.w - stretch * 0.4, h: base.h + stretch };
  const notch = (mode === "notch" && !(dragging && pull.floating)) || (dragging && pull.home);
  const bottom = notchBottom(size.h, open, hidden);
  const radius = notch
    ? `0 0 ${bottom}px ${bottom}px`
    : hidden
      ? "0 0 6px 6px"
      : open || reading
        ? popup?.size === "large" && !open
          ? "30px"
          : "28px"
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
      inside.current = payload.inside;
      if (hidden || dragging) return;
      if (payload.inside) {
        window.clearTimeout(closeTimer);
        closeTimer = 0;
        // Reading a popup: hold it still; a click opens the island.
        if (readingRef.current) {
          pausePopup(true);
          return;
        }
        if (gameRef.current) return;
        if (!openTimer) openTimer = window.setTimeout(() => hoverOpen.current(), OPEN_DELAY);
      } else {
        pausePopup(false);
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
  }, [hidden, dragging, pausePopup]);

  // Something dragged from elsewhere toward the top of the screen: open the
  // shelf as a big drop target before it even reaches the island.
  const peekRef = useRef<PeekState>(PEEK_IDLE);
  useEffect(() => {
    let endTimer = 0;
    const un = getCurrentWebviewWindow().listen<CursorPayload>("overlay://cursor", ({ payload }) => {
      const [next, action] = peekStep(peekRef.current, payload, performance.now(), WINDOW_W / 2, gameRef.current);
      peekRef.current = next;
      if (action === "open") {
        window.clearTimeout(endTimer);
        // Make sure every part of the island takes the drop (WebView2 may have rebuilt its windows).
        void invoke("island_drop_arm").catch(() => undefined);
        setHidden(false);
        setDir(1);
        setPage(PAGES.indexOf("shelf"));
        setDropping(true);
        setOpen(true);
      } else if (action === "end") {
        // Let go somewhere else: fold away again (a drop on the island keeps it open).
        endTimer = window.setTimeout(() => {
          setDropping(false);
          if (!payload.inside) setOpen(false);
        }, 700);
      }
    });
    return () => {
      window.clearTimeout(endTimer);
      void un.then((f) => f());
    };
  }, []);

  // Files dragged onto the island (from File Explorer or any app) open the
  // shelf; dropping keeps them there. Two sources say so: the core's own drop
  // target ("island://drop", which survives WebView2 rebuilding its windows)
  // and the webview's built-in one. The shelf ignores a path it already has.
  const addToShelf = shelf.add;
  useEffect(() => {
    const onDrop = (kind: string, paths: string[]) => {
      if (!awake.current) return;
      if (kind === "enter") {
        setDropCount(paths.length);
        setDropping(true);
        setHidden(false);
        setDir(1);
        setPage(PAGES.indexOf("shelf"));
        setOpen(true);
      } else if (kind === "drop") {
        setDropping(false);
        setDropCount(0);
        if (paths.length) addToShelf(paths);
      } else if (kind === "leave") {
        setDropping(false);
        setDropCount(0);
      }
    };
    const win = getCurrentWebviewWindow();
    const unCore = win.listen<{ kind: string; paths: string[] }>("island://drop", ({ payload }) => onDrop(payload.kind, payload.paths));
    const unWeb = win.onDragDropEvent(({ payload }) => onDrop(payload.type, "paths" in payload ? payload.paths : []));
    void invoke("island_drop_arm").catch(() => undefined);
    return () => {
      void unCore.then((f) => f());
      void unWeb.then((f) => f());
    };
  }, [addToShelf]);

  // Opening the island over a "downloaded" popup puts the file on the shelf, ready to drag.
  const { dismiss, show } = live;
  useEffect(() => {
    readingRef.current = reading && !open;
    gameRef.current = gameActive && !game.manual;
  });

  // Ctrl+Alt+G: the game panel, open or shut.
  useEffect(() => {
    const un = getCurrentWebviewWindow().listen("gamemode://hotkey", () => {
      if (!awake.current) return;
      setHidden(false);
      setDir(1);
      setPage(PAGES.indexOf("game"));
      setOpen((o) => !o);
    });
    return () => void un.then((f) => f());
  }, []);
  useEffect(() => {
    hoverOpen.current = () => {
      if (popup?.body.kind === "download") {
        addToShelf([popup.body.path]);
        setPage(PAGES.indexOf("shelf"));
        dismiss();
      } else if (activity.kind === "music" || popup?.body.kind === "track") {
        // Music playing: open straight onto Now Playing.
        setPage(PAGES.indexOf("media"));
      }
      setOpen(true);
    };
  }, [popup, dismiss, addToShelf, activity.kind]);

  // The dock's music pill (or anything else) asks for a page.
  useEffect(() => {
    const un = getCurrentWebviewWindow().listen<{ page: Page }>("island://open", ({ payload }) => {
      const i = PAGES.indexOf(payload.page);
      if (i < 0 || !awake.current) return;
      setDir(1);
      setPage(i);
      setHidden(false);
      setOpen(true);
    });
    return () => void un.then((f) => f());
  }, []);
  const toShelf = (paths: string[]) => {
    addToShelf(paths);
    setDir(1);
    setPage(PAGES.indexOf("shelf"));
    setHidden(false);
    setOpen(true);
  };

  // A new song while the island rests: a short "now playing" popup.
  const lastTrack = useRef<string | null>(null);
  useEffect(() => {
    const id = media.available && media.title ? `${media.title}\u0000${media.artist}` : null;
    const prev = lastTrack.current;
    lastTrack.current = id;
    if (!id || prev === null || prev === id || !media.playing || open || settings["island.trackChange"] === "0") return;
    show({ kind: "track", title: media.title, artist: media.artist, artwork: media.artwork });
  }, [media.available, media.title, media.artist, media.artwork, media.playing, open, settings, show]);

  // The end of a focus block or a break.
  const lastPhase = useRef<string | null>(null);
  useEffect(() => {
    const now = focus.running ? focus.phase : "idle";
    const prev = lastPhase.current;
    lastPhase.current = now;
    if (prev === "work" && now !== "work") show({ kind: "focus", phase: "work" });
    else if (prev?.endsWith("break") && now !== prev) show({ kind: "focus", phase: "break" });
  }, [focus.running, focus.phase, show]);

  // Drag runs in the core until the button is released; it streams the
  // stretch, the break-free moment and the home preview back here.
  useEffect(() => {
    const un = getCurrentWebviewWindow().listen<DragPayload>("island://drag", ({ payload }) => setPull(payload));
    return () => void un.then((f) => f());
  }, []);

  // The core asks for a page: open on it at full size, unseen. Shown, the
  // content fades in where the native island left off.
  useEffect(() => {
    if (!PANEL) return;
    let turn = 0;
    const begin = (r: PanelRequest | null) => {
      if (!r) return;
      const mine = ++turn;
      awake.current = true;
      // Until the cursor loop says otherwise.
      inside.current = true;
      setStage((s) => (s === "up" ? s : "ready"));
      setMode(r.floating ? "floating" : "notch");
      setHidden(false);
      setDir(1);
      setPage(Math.max(0, PAGES.indexOf(r.page)));
      setDropping(r.dropping);
      setDropCount(r.count);
      if (r.dropping) peekRef.current = { ...PEEK_IDLE, down: true, peeking: true };
      if (r.shelf.length) addToShelf(r.shelf);
      setOpen(true);
      // The size depends on these; frames may not run while nothing shows.
      const painted = new Promise<void>((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => done()));
        window.setTimeout(done, 80);
      });
      void Promise.allSettled([invoke("media_state"), invoke("permission_list")])
        .then(() => painted)
        .then(() => mine === turn && invoke("island_panel_ready"))
        .catch(() => undefined);
    };
    const win = getCurrentWebviewWindow();
    const uns = [
      win.listen<PanelRequest>("panel://open", ({ payload }) => begin(payload)),
      win.listen("panel://shown", () => setStage("up")),
      win.listen("panel://cancel", () => {
        turn++;
        awake.current = false;
        setStage("asleep");
        setOpen(false);
      }),
    ];
    // Asked while this page was still loading.
    void Promise.all(uns).then(() => invoke<PanelRequest | null>("island_panel_request")).then(begin).catch(() => undefined);
    return () => uns.forEach((u) => void u.then((f) => f()));
  }, [addToShelf]);

  useEffect(() => {
    // Unseen frames may not have run: say where to click right away.
    if (PANEL && stage === "up") sendShape();
  }, [stage, sendShape]);

  // Folded up: the core draws the island again.
  useEffect(() => {
    if (!PANEL || stage !== "up" || open || dragging) return;
    const id = window.setTimeout(() => {
      awake.current = false;
      setStage("asleep");
      setDropping(false);
      void invoke("island_panel_closed", { page: PAGES[page], hidden, floating: mode === "floating", inside: inside.current }).catch(() => undefined);
    }, FOLD_MS);
    return () => window.clearTimeout(id);
  }, [stage, open, dragging, page, hidden, mode]);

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

  const onPointerUp = (e: ReactPointerEvent) => {
    if (press.current && hidden) setHidden(false);
    // A click on a popup (not on one of its buttons) opens the island.
    if (press.current && reading && !open && !(e.target as HTMLElement).closest(NO_DRAG)) {
      pausePopup(false);
      hoverOpen.current();
    }
    press.current = null;
  };

  const onWheel = (e: WheelEvent) => {
    // Flick a popup away upwards.
    if (!open && popup && e.deltaY < -8) {
      dismiss();
      return;
    }
    if (!open) return;
    // A list that can still scroll this way takes the wheel; at its end the wheel moves on.
    const box = (e.target as HTMLElement).closest<HTMLElement>("[data-scroll]");
    if (box && (e.deltaY > 0 ? box.scrollTop + box.clientHeight < box.scrollHeight - 1 : box.scrollTop > 0)) {
      wheelLock.current = e.timeStamp + 320;
      return;
    }
    const now = e.timeStamp;
    if (now < wheelLock.current || Math.abs(e.deltaY) < 8) return;
    wheelLock.current = now + 320;
    go(e.deltaY > 0 ? 1 : -1);
  };

  const go = (step: number) => {
    setDir(step);
    setPage((p) => (p + step + PAGES.length) % PAGES.length);
  };

  // Right-click: open the island on its own settings page.
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    setHidden(false);
    setDir(1);
    setPage(PAGES.indexOf("settings"));
    setOpen(true);
  };

  const hideIsland = () => {
    setOpen(false);
    setHidden(true);
    // The top edge swallows it: hiding always tucks it into the notch.
    if (mode === "floating") void dock();
  };

  const dock = async () => {
    const m = await invoke<Mode>("island_set_mode", { mode: "notch" }).catch(() => "notch" as Mode);
    setMode(m);
    saveMode(m);
  };

  useEffect(() => {
    askingRef.current = !!asking;
  }, [asking]);

  // Dev builds: scripted checks over CDP can open pages and raise popups.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    Object.assign(window, {
      __island: {
        open: (p: Page) => {
          setPage(PAGES.indexOf(p));
          setHidden(false);
          setOpen(true);
        },
        close: () => setOpen(false),
        quiet: setDevQuiet,
        show,
        shelf: addToShelf,
        clearShelf: shelf.clear,
        mock: (m: Partial<typeof realMedia> | null) => setMockMedia(m ? { ...realMedia, available: true, playing: true, sampledAt: Date.now(), ...m } : null),
      },
    });
  }, [show, realMedia, addToShelf, shelf.clear]);

  return (
    <div className="relative h-full w-full select-none" style={{ width: WINDOW_W, ...skinVars(skin, material) }}>
      <motion.div
        ref={shapeRef}
        role="region"
        aria-label="Cloudy island"
        className="absolute text-[var(--island-text)]"
        initial={false}
        animate={{
          width: size.w,
          height: size.h,
          left: (WINDOW_W - size.w) / 2 + (stretch ? pull.lean : 0),
          top: notch ? 0 : FLOAT_TOP,
          borderRadius: radius,
          boxShadow: hidden ? "0 0 0 0 rgba(0,0,0,0)" : notch && !open ? "0 6px 14px -8px rgba(0,0,0,0.5)" : "0 18px 40px -14px rgba(0,0,0,0.55)",
        }}
        transition={stage !== "up" ? { duration: 0 } : dragging && !pull.floating ? STRETCH : SPRING}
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
        <NotchShoulders on={notch} r={shoulderRadius(size.h, open, hidden)} height={size.h} glass={glass} />
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-0 z-10 rounded-[inherit] ${
            notch ? "shadow-[inset_0_-1px_0_0_var(--island-ring)]" : "shadow-[inset_0_0_0_1px_var(--island-ring)]"
          }`}
        />
        <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
        <AnimatePresence initial={false} mode="popLayout">
          {hidden || stage === "asleep" ? null : open ? (
            <motion.div
              key="open"
              className="absolute inset-0 flex flex-col"
              initial={stage === "up" ? { opacity: 0, scale: 0.96, filter: "blur(6px)" } : false}
              animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
              exit={{ opacity: 0, scale: 0.98, filter: "blur(4px)", transition: { duration: 0.12 } }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1], delay: 0.06 }}
            >
              <div className={`relative min-w-0 flex-1 ${PANEL ? "transition-opacity duration-200 ease-out" : ""} ${stage === "up" ? "" : "opacity-0"}`}>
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
                    {current === "game" && (
                      <GamePage game={game} fpsHistory={game.fpsHistory} mode={(settings["island.game"] as "auto" | "on" | "off") || "auto"} setMode={(m) => setSetting("island.game", m)} />
                    )}
                    {current === "weather" && <WeatherPage units={settings["weather.units"]} />}
                    {current === "controls" && (
                      <ControlsPage
                        settings={settings}
                        set={setSetting}
                        gameActive={gameActive}
                        onMixer={() => {
                          setDir(1);
                          setPage(PAGES.indexOf("mixer"));
                        }}
                      />
                    )}
                    {current === "clock" && <ClockPage onSettings={() => void invoke("open_window", { label: "lab" })} />}
                    {current === "calendar" && <CalendarPage />}
                    {current === "media" && (
                      <MediaPage
                        media={media}
                        send={sendMedia}
                        error={mediaError}
                        lyrics={lyrics}
                        status={lyricsStatus}
                        lyricsSetting={settings["island.lyrics"]}
                        setLyrics={(on) => setSetting("island.lyrics", on ? "1" : "0")}
                      />
                    )}
                    {current === "focus" && <FocusPage />}
                    {current === "agents" && <AgentsPage snapshot={snapshot} />}
                    {current === "notes" && <NotesPage />}
                    {current === "clipboard" && <ClipboardPage />}
                    {current === "shelf" && (
                      <ShelfPage
                        shelf={shelf}
                        dropping={dropping}
                        dropCount={dropCount}
                        view={settings["island.shelfView"]}
                        setView={(v) => setSetting("island.shelfView", v)}
                        expire={settings["island.shelfExpire"]}
                        setExpire={(v) => setSetting("island.shelfExpire", v)}
                      />
                    )}
                    {current === "mixer" && <MixerPage />}
                    {current === "settings" && (
                      <SettingsPage
                        settings={settings}
                        set={setSetting}
                        floating={mode === "floating"}
                        onHide={hideIsland}
                        onDock={() => void dock()}
                        onAllSettings={() => void invoke("open_window", { label: "lab" })}
                        onQuit={() => void invoke("app_quit")}
                      />
                    )}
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
              key={showHud ? "hud" : popup ? `popup-${popup.id}` : `pill-${activity.kind}`}
              className="absolute inset-0"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ duration: 0.2, delay: 0.08 }}
            >
              {showHud ? <GameHud game={game} /> : <LiveActivity activity={activity} pet={pet} lyric={showLyricPill ? (lyricLine ?? "") : null} popup={{ until: live.until, left: live.left, paused: live.paused, onShelf: toShelf, dismiss }} />}
            </motion.div>
          )}
        </AnimatePresence>
        </div>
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

/**
 * The two concave fillets where the notch flows out of the top edge, so it
 * reads as a cut-out of the screen and not a box hanging from it. Each is a
 * square in the island's colour with a quarter circle bitten out; the colour
 * layers are sized to the shape's height, so satin's sheen lines up exactly.
 */
function NotchShoulders({ on, r, height, glass }: { on: boolean; r: number; height: number; glass: boolean }) {
  // Images only (colours as flat gradients), so the size below never fights a shorthand.
  const flat = (v: string) => `linear-gradient(${v}, ${v})`;
  const fill = ["var(--island-sheen)", flat("var(--island)"), ...(glass ? [flat("var(--island-veil)")] : [])].join(", ");
  const side = (left: boolean) => (
    <motion.span
      aria-hidden
      className="pointer-events-none absolute top-0"
      style={{
        [left ? "right" : "left"]: "100%",
        backgroundImage: fill,
        backgroundSize: `100% ${height}px`,
        WebkitMaskImage: `radial-gradient(circle at ${left ? "0" : "100%"} 100%, transparent ${r - 0.5}px, #000 ${r}px)`,
        maskImage: `radial-gradient(circle at ${left ? "0" : "100%"} 100%, transparent ${r - 0.5}px, #000 ${r}px)`,
      }}
      initial={false}
      animate={{ width: on ? r : 0, height: on ? r : 0, opacity: on ? 1 : 0 }}
      transition={SPRING}
    />
  );
  return (
    <>
      {side(true)}
      {side(false)}
    </>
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

/** The local hour, refreshed each minute (for quiet hours). */
function useHour() {
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    const id = window.setInterval(() => setHour(new Date().getHours()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return hour;
}
