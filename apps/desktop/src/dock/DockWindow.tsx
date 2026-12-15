import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AnimatePresence, motion, Reorder } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./dock.css";
import { useSettings } from "../lib/settings";
import { useT } from "../lib/i18n";
import { useMedia } from "../lib/media";
import { isTauri } from "../lib/agents";
import { dockTheme, glassVariant, hexToRgb, themeVars, type DockTheme } from "./themes";
import { wallMapping, type ShapeState } from "./LiquidShape";
import { BUMP_LIFT, DockEngine } from "./engine";
import { useDockApps, useDockStats, useNetGlyph, useOverlayCursor, usePrefersReducedMotion, type CursorPayload, type DockApp } from "./useDock";
import { AppIcon } from "./AppIcon";
import { ICON as MAG_ICON, LIFT as MAG_LIFT, Magnifier, PEAK, BAR_PEAK, readLevel } from "./magnify";
import { StartSlot } from "./StartSlot";
import { Clock, MusicPill, NetGlyph, SearchField, ShowDesktop, StatPills, TrayButton, useArtTint, WeatherChip } from "./Widgets";
import { boxToPhys, frameTransform, layoutBox, logicalSize, sideId, sideOf, toLogical, toPhys, uprightTransform, type Side } from "./orient";

/** Gap between the bar and the bottom of the screen (CSS px). */
const BOTTOM_GAP = 8;
const BAR_H = 48;
/** How far the bar slides down when auto-hidden (CSS px). */
const HIDE_SHIFT = BAR_H + BOTTOM_GAP + 24;
/** How long the cursor must be away before an auto-hidden bar slides off. */
const HIDE_DELAY_MS = 600;
/** How far the music pill must be dragged before it detaches (CSS px). */
const DETACH_PX = 8;

/** Mix two #rrggbb colours (t = share of b). */
function mixHex(a: string, b: [number, number, number], t: number): string {
  const [r, g, bl] = hexToRgb(a).map((c) => c * 255);
  const m = (x: number, y: number) => Math.round(x + (y - x) * t);
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${hex(m(r!, b[0]))}${hex(m(g!, b[1]))}${hex(m(bl!, b[2]))}`;
}

/**
 * Music ambience: while something plays, the bar takes on a little of the
 * cover art's colour. Dark themes take a deeper share (white ink stays
 * legible); light themes a pastel one (dark ink stays legible).
 */
function withAmbience(t: DockTheme, art: [number, number, number] | null): DockTheme {
  if (!art || t.id === "glass") return t;
  if (t.dark) {
    const deep: [number, number, number] = [art[0] * 0.55, art[1] * 0.55, art[2] * 0.55];
    return { ...t, fill: mixHex(t.fill, deep, 0.42), well: mixHex(t.well, deep, 0.42), hover: mixHex(t.hover, deep, 0.36) };
  }
  const pastel: [number, number, number] = [art[0] * 0.35 + 255 * 0.65, art[1] * 0.35 + 255 * 0.65, art[2] * 0.35 + 255 * 0.65];
  return { ...t, fill: mixHex(t.fill, pastel, 0.5), well: mixHex(t.well, pastel, 0.4), hover: mixHex(t.hover, pastel, 0.34) };
}

type MenuKind = "app" | "start" | "bar" | "tray" | "more" | "calendar" | "volume" | "stats" | "weather";

interface WallpaperInfo {
  hasImage: boolean;
  position: string;
  color: string;
  monitor: [number, number, number, number];
  version: string;
}

export function DockWindow() {
  const [settings, set] = useSettings();
  const t = useT();
  const apps = useDockApps();
  const { media, send } = useMedia();
  const stats = useDockStats();
  const reducedMotion = usePrefersReducedMotion();
  const [wallLuma, setWallLuma] = useState(0.4);
  const base = dockTheme(settings["dock.theme"]);
  const artTint = useArtTint(media.artwork);
  const ambience = settings["dock.ambience"] !== "0" && media.available && media.playing ? artTint : null;
  const theme = withAmbience(glassVariant(base, wallLuma), ambience);
  const autohide = settings["dock.autohide"] === "1";
  const genieOn = settings["dock.genie"] !== "0" && !reducedMotion;
  const bulgeOn = settings["dock.bulge"] !== "0" && !reducedMotion;
  const [startWidthLive, setStartWidthLive] = useState<number | null>(null);
  const side = sideOf(settings["dock.position"]);
  const vertical = side !== "bottom";
  /** Full bar (apps, search, music, stats, clock) on the bottom; icons-only macOS dock otherwise. Side docks are always icons only. */
  const bar = !vertical && settings["dock.layout"] !== "mac";
  const net = useNetGlyph(bar);
  const magLevel = reducedMotion ? "off" : readLevel(settings["dock.magnify"]);
  const magnifyOn = magLevel !== "off";
  /** How far a fully swollen icon reaches above the bar (px): the click area grows by this much. */
  const magRise = magnifyOn ? Math.ceil((Math.min(PEAK[magLevel], bar ? BAR_PEAK : Infinity) - 1) * (MAG_LIFT + MAG_ICON)) + 6 : 4;
  // A side dock keeps a square Start slot (a stretched banner would turn sideways).
  const startWidth = vertical ? 36 : (startWidthLive ?? (Number(settings["dock.startWidth"]) || 48));
  /** Logical frame (see orient.ts): the bar always lays out as if at the bottom. */
  const [winSize, setWinSize] = useState<[number, number]>(() => [window.innerWidth, window.innerHeight]);
  useEffect(() => {
    const on = () => setWinSize([window.innerWidth, window.innerHeight]);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const [lw, lh] = logicalSize(side, winSize[0], winSize[1]);
  // Cursor events and timers read these between renders.
  const frame = useRef<{ side: Side; lw: number; lh: number }>({ side, lw, lh });
  useLayoutEffect(() => {
    frame.current = { side, lw, lh };
  });

  const [engine] = useState(() => new DockEngine());
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  /** A dock menu is open (it lives in its own window, see DockMenuWindow). */
  const [menu, setMenuOpen] = useState(false);
  /** Open a dock menu for the control at physical point (x, y): it hangs off the bar's inner face there. */
  const openMenu = useCallback(
    (kind: MenuKind, x: number, y: number, appId?: string) => {
      const f = frame.current;
      const [lx] = toLogical(f.side, f.lh, x, y);
      const [ax, ay] = toPhys(f.side, f.lh, lx, engine.shape.y0);
      setMenuOpen(true);
      void invoke("dock_menu_open", { kind, x: ax, y: ay, appId: appId ?? null }).catch(() => setMenuOpen(false));
    },
    [engine],
  );
  const [dragging, setDragging] = useState(false);
  /** Tooltip: the app and its icon's centre along the bar (logical x). */
  const [tip, setTip] = useState<{ app: DockApp; x: number } | null>(null);
  /** The bar's top edge in the logical frame (for tooltips). */
  const [barTop, setBarTop] = useState(window.innerHeight - BOTTOM_GAP - BAR_H);
  const [hiddenState, setHidden] = useState(false);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const keepShown = menu || dragging || launcherOpen;
  const hidden = autohide && hiddenState && !keepShown;
  const stageRef = useRef<HTMLDivElement>(null);

  // ------------------------------------------------------------- renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!engine.attach(canvas)) {
      // No WebGL2: the bar paints itself with CSS instead.
      queueMicrotask(() => setFallback(true));
      return;
    }
    const ro = new ResizeObserver(() => engine.resize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1));
    ro.observe(canvas);
    return () => {
      ro.disconnect();
      engine.detach();
    };
  }, [engine]);

  useEffect(() => engine.setTheme(theme), [engine, theme]);
  useEffect(() => engine.setBulgeEnabled(bulgeOn), [engine, bulgeOn]);
  useEffect(() => engine.setSuppressed(menu || hidden), [engine, menu, hidden]);
  useEffect(() => engine.setSide(sideId(side)), [engine, side]);

  // ------------------------------------------------------------- hitboxes
  const publishHitboxes = useCallback(() => {
    if (!isTauri()) return;
    const s = engine.shape;
    const boxes: { x: number; y: number; width: number; height: number }[] = [];
    if (dragging) {
      boxes.push({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight });
    } else if (hidden) {
      // Tucked away: nothing to click; the cursor at the screen edge brings it back.
    } else {
      // Extra room above for icons while they are magnified, and to the sides
      // for the icons-only dock, which widens as neighbours make room.
      const side = magnifyOn && !bar ? 72 : 2;
      const f = frame.current;
      const b = boxToPhys(f.side, f.lh, { x0: s.x0 - side, y0: s.y0 - magRise, x1: s.x1 + side, y1: s.y1 + 2 });
      boxes.push({ x: b.x0, y: b.y0, width: b.x1 - b.x0, height: b.y1 - b.y0 });
    }
    void invoke("set_hitboxes", { hitboxes: boxes }).catch(() => undefined);
  }, [engine, dragging, hidden, magnifyOn, bar, magRise]);

  // Where each icon sits (as if showing), so a window minimised from its title
  // bar can pour into the right one. Coalesced: layout settles in bursts.
  const iconsTimer = useRef(0);
  const publishIcons = useCallback(() => {
    if (!isTauri() || iconsTimer.current) return;
    iconsTimer.current = window.setTimeout(() => {
      iconsTimer.current = 0;
      const f = frame.current;
      const rects: [string, [number, number, number, number]][] = [];
      barRef.current?.querySelectorAll<HTMLElement>("[data-app-id]").forEach((el) => {
        // Layout box: ignores the auto-hide slide, so it's where the icon sits when shown.
        const r = boxToPhys(f.side, f.lh, layoutBox(el, stageRef.current));
        if (r.x1 - r.x0 > 8) rects.push([el.dataset.appId!, [r.x0 + 4, r.y0 + 4, r.x1 - r.x0 - 8, r.y1 - r.y0 - 8]]);
      });
      void invoke("dock_icon_rects", { rects }).catch(() => undefined);
    }, 160);
  }, []);
  useEffect(() => publishIcons(), [apps, publishIcons]);
  useEffect(() => () => window.clearTimeout(iconsTimer.current), []);

  // The shape follows the content on every frame it changes (incl. while
  // icons animate in or out), so outline and content never drift apart.
  const [mag] = useState(() => new Magnifier());
  const measureMag = useCallback(() => {
    const el = barRef.current;
    if (!el) return;
    mag.measure(Array.from(el.querySelectorAll<HTMLElement>("[data-app-id] [data-mag]")), (slot) => {
      const r = layoutBox(slot, stageRef.current);
      return (r.x0 + r.x1) / 2;
    });
  }, [mag]);
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const measure = () => {
      // Layout box in the logical frame: unaffected by the auto-hide slide or the side turn.
      const b = layoutBox(el, stageRef.current);
      engine.setRect(b.x0, b.y0, b.x1, b.y1);
      measureMag();
      // While icons swell the bar resizes every frame: the shape follows, the core hears once at rest.
      if (mag.active) return;
      setBarTop(b.y0);
      const f = frame.current;
      const [sx, sy] = toPhys(f.side, f.lh, b.x0 + 6, b.y0);
      if (isTauri()) void invoke("dock_start_anchor", { x: sx, y: sy }).catch(() => undefined);
      publishHitboxes();
      publishIcons();
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    mag.listen(measure);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      mag.listen(null);
      window.removeEventListener("resize", measure);
    };
  }, [engine, publishHitboxes, publishIcons, side, lw, lh, mag, measureMag]);
  useEffect(() => mag.configure(magLevel, bar), [mag, magLevel, bar]);
  useEffect(() => measureMag(), [apps, measureMag]);
  useEffect(() => {
    // Dev builds expose the magnifier for scripted checks over CDP.
    if (import.meta.env.DEV) Object.assign(window, { __mag: mag });
    return () => mag.dispose();
  }, [mag]);

  useEffect(() => {
    publishHitboxes();
  }, [menu, publishHitboxes]);
  useEffect(() => {
    if (!isTauri()) return;
    const un = listen<boolean>("dock://menu", ({ payload }) => setMenuOpen(payload));
    return () => void un.then((f) => f());
  }, []);

  // ------------------------------------------------------------- auto-hide
  const hideTimer = useRef(0);
  const lastCursor = useRef<CursorPayload | null>(null);
  // Cursor events arrive between renders: read the live state from refs, so a
  // move right after a reveal never sees the old "hidden" value.
  const hiddenRef = useRef(false);
  const keepRef = useRef(false);
  useLayoutEffect(() => {
    hiddenRef.current = hiddenState;
    keepRef.current = keepShown;
  });
  const armHide = useCallback(() => {
    if (hideTimer.current) return;
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = 0;
      if (keepRef.current) return;
      hiddenRef.current = true;
      setHidden(true);
    }, HIDE_DELAY_MS);
  }, []);
  const onEdge = useCallback(
    (p: CursorPayload) => {
      lastCursor.current = p;
      if (!autohide) return;
      const s = engine.shape;
      const { lw, lh } = frame.current;
      const onScreen = p.x >= 0 && p.x <= lw;
      const atEdge = onScreen && p.y >= lh - 3;
      const overBar = p.x >= s.x0 - 24 && p.x <= s.x1 + 24 && p.y >= s.y0 - 40 && p.y <= lh + 2;
      const keep = keepRef.current;
      if (atEdge || keep || (overBar && !hiddenRef.current)) {
        window.clearTimeout(hideTimer.current);
        hideTimer.current = 0;
        if (atEdge || keep) {
          hiddenRef.current = false;
          setHidden(false);
        }
      } else if (!hiddenRef.current) {
        armHide();
      }
    },
    [autohide, engine, armHide],
  );
  // A menu or the launcher just closed: tuck away again unless the cursor is on the bar.
  useEffect(() => {
    if (!autohide || keepShown) return;
    const p = lastCursor.current;
    const s = engine.shape;
    const overBar = !!p && p.x >= s.x0 - 24 && p.x <= s.x1 + 24 && p.y >= s.y0 - 40;
    if (!overBar) armHide();
  }, [autohide, keepShown, engine, armHide]);
  // Something pours into the dock (title-bar genie): come up, then tuck away again.
  useEffect(() => {
    if (!isTauri()) return;
    const un = listen("dock://peek", () => {
      hiddenRef.current = false;
      setHidden(false);
      window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => {
        hideTimer.current = 0;
        if (keepRef.current) return;
        hiddenRef.current = true;
        setHidden(true);
      }, HIDE_DELAY_MS + 900);
    });
    return () => void un.then((f) => f());
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    const un = listen<boolean>("dock://launcher", ({ payload }) => {
      setLauncherOpen(payload);
      if (payload) {
        hiddenRef.current = false;
        setHidden(false);
      }
    });
    return () => void un.then((f) => f());
  }, []);
  useEffect(() => {
    if (!autohide) return;
    const first = window.setTimeout(() => setHidden(true), 1200);
    return () => window.clearTimeout(first);
  }, [autohide]);

  // ------------------------------------------------------------- magnification
  // The cursor along the bar while it's over the icons, else null. Fed by the
  // window's own pointer events (display rate) and by the core's cursor feed
  // (which still works where the window lets clicks through).
  const magnify = useCallback(
    (p: { x: number; y: number }) => {
      const s = engine.shape;
      const over = magnifyOn && !hiddenRef.current && !keepRef.current && p.x >= s.x0 - 8 && p.x <= s.x1 + 8 && p.y >= s.y0 - magRise && p.y <= frame.current.lh;
      mag.point(over ? p.x : null);
    },
    [engine, magnifyOn, magRise, mag],
  );
  const onRootPointer = useCallback(
    (e: React.PointerEvent) => {
      const f = frame.current;
      const [x, y] = toLogical(f.side, f.lh, e.clientX, e.clientY);
      magnify({ x, y });
    },
    [magnify],
  );
  // Menus, drags and hiding settle the icons back down.
  useEffect(() => {
    if (keepShown || hidden) mag.point(null);
  }, [keepShown, hidden, mag]);

  // ------------------------------------------------------------- liquid bulge
  useOverlayCursor(
    useCallback(
      (raw: CursorPayload) => {
        // Everything below works in the logical frame; -9999 means "cursor gone".
        const gone = raw.x < -9000;
        const f = frame.current;
        const [x, y] = gone ? [raw.x, raw.y] : toLogical(f.side, f.lh, raw.x, raw.y);
        const p = { ...raw, x, y };
        engine.setCursor(gone ? null : { x, y });
        onEdge(p);
        if (gone) mag.point(null);
        else magnify(p);
      },
      [engine, onEdge, magnify, mag],
    ),
  );

  // ------------------------------------------------------------- wallpaper (glass)
  /** True while the live backdrop owns the glass texture. */
  const liveRef = useRef(false);
  const loadWallpaper = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const info = await invoke<WallpaperInfo>("dock_wallpaper");
      const origin = await getCurrentWindow().outerPosition();
      const dpr = window.devicePixelRatio || 1;
      let bitmap: ImageBitmap | null = null;
      let natural: [number, number] = [info.monitor[2] || 1, info.monitor[3] || 1];
      if (info.hasImage) {
        const buf = await invoke<ArrayBuffer>("dock_wallpaper_image");
        let bmp = await createImageBitmap(new Blob([buf]));
        natural = [bmp.width, bmp.height];
        // Never keep more pixels than the monitor can show.
        const maxW = Math.max(640, info.monitor[2]);
        if (bmp.width > maxW) {
          const scaled = await createImageBitmap(bmp, { resizeWidth: maxW, resizeHeight: Math.round((bmp.height * maxW) / bmp.width), resizeQuality: "high" });
          bmp.close();
          bmp = scaled;
        }
        bitmap = bmp;
      }
      const mapping = wallMapping({ position: info.position, monitor: info.monitor, image: natural, windowOrigin: [origin.x, origin.y], dpr, bg: hexToRgb(info.color) });
      if (liveRef.current) {
        bitmap?.close();
        return;
      }
      const f = frame.current;
      setWallLuma(bitmap ? stripLuma(bitmap, mapping, boxToPhys(f.side, f.lh, engine.shape)) : luma(hexToRgb(info.color)));
      engine.setWallpaper(bitmap, mapping);
    } catch {
      // Glass falls back to the desktop colour; matte themes don't need it.
    }
  }, [engine]);

  useEffect(() => {
    if (!isTauri()) return;
    const first = window.setTimeout(() => void loadWallpaper(), 0);
    const un = listen("dock://wallpaper", () => void loadWallpaper());
    const unMoved = getCurrentWindow().onMoved(() => void loadWallpaper());
    return () => {
      window.clearTimeout(first);
      void un.then((f) => f());
      void unMoved.then((f) => f());
    };
  }, [loadWallpaper]);

  // ------------------------------------------------------------- live backdrop (glass)
  // Real refraction of whatever is behind the dock (live wallpapers too).
  const glassOn = base.id === "glass";
  useEffect(() => {
    if (!isTauri() || !glassOn || hidden) return;
    let alive = true;
    let timer = 0;
    let n = 0;
    liveRef.current = true;
    const tick = async () => {
      const t0 = performance.now();
      try {
        const buf = await invoke<ArrayBuffer>("dock_backdrop");
        if (!alive) return;
        const v = new DataView(buf);
        const w = v.getUint32(0, true);
        const h = v.getUint32(4, true);
        const px = new Uint8Array(buf, 8);
        engine.setBackdrop(px, w, h);
        if (n++ % 15 === 0) setWallLuma(rowLuma(px, w, h, frame.current.side === "bottom" ? (engine.shape.y0 + engine.shape.y1) / 2 / Math.max(1, window.innerHeight) : 0.5));
      } catch {
        // Capture unavailable: fall back to the still wallpaper.
        liveRef.current = false;
        void loadWallpaper();
        return;
      }
      // shortcut: fixed ~15 fps poll; upgrade to change-driven Windows.Graphics.Capture frames if GPU cost shows up.
      if (alive) timer = window.setTimeout(() => void tick(), Math.max(0, 66 - (performance.now() - t0)));
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      liveRef.current = false;
      void invoke("dock_backdrop_stop").catch(() => undefined);
      void loadWallpaper();
    };
  }, [engine, glassOn, hidden, loadWallpaper]);

  // ------------------------------------------------------------- first paint → show
  useEffect(() => {
    if (!isTauri()) return;
    let b = 0;
    const a = requestAnimationFrame(() => {
      engine.draw();
      b = requestAnimationFrame(() => void invoke("dock_ready").catch(() => undefined));
    });
    return () => {
      cancelAnimationFrame(a);
      cancelAnimationFrame(b);
    };
  }, [engine]);

  // ------------------------------------------------------------- tooltips
  const tipTimer = useRef(0);
  const tipShownAt = useRef(0);
  const onHover = useCallback((app: DockApp | null, px: number, py: number) => {
    window.clearTimeout(tipTimer.current);
    if (!app) {
      setTip((t) => {
        if (t) tipShownAt.current = performance.now();
        return null;
      });
      return;
    }
    const warm = performance.now() - tipShownAt.current < 600;
    const f = frame.current;
    const [x] = toLogical(f.side, f.lh, px, py);
    tipTimer.current = window.setTimeout(() => setTip({ app, x }), warm ? 0 : 420);
  }, []);

  // ------------------------------------------------------------- app order (drag to reorder pins)
  const pinned = useMemo(() => (apps ?? []).filter((a) => a.pinned), [apps]);
  const running = useMemo(() => (apps ?? []).filter((a) => !a.pinned), [apps]);
  const [order, setOrder] = useState<string[]>([]);
  const dragMoved = useRef(false);
  const pinnedIds = pinned.map((a) => a.id).join("|");
  const [orderFor, setOrderFor] = useState("");
  if (!dragging && orderFor !== pinnedIds) {
    setOrderFor(pinnedIds);
    setOrder(pinned.map((a) => a.id));
  }
  const byId = useMemo(() => new Map((apps ?? []).map((a) => [a.id, a])), [apps]);
  // "Icons on the dock": pins first, then running apps; the rest go behind "+N".
  const maxApps = Number(settings["dock.maxApps"]) || 0;
  const pinCap = maxApps ? Math.min(order.length, maxApps) : order.length;
  const shownOrder = order.slice(0, pinCap);
  const runCap = maxApps ? Math.max(0, maxApps - pinCap) : running.length;
  const overflow = [...order.slice(pinCap).map((id) => byId.get(id)), ...running.slice(runCap)].filter((a): a is DockApp => !!a);

  const activate = useCallback(
    (app: DockApp, r: DOMRect) => {
      if (dragMoved.current) return;
      // Icon rect for the genie: the window pours into (or out of) this spot.
      const icon = [r.left + 4, r.top + 4, r.width - 8, r.height - 8];
      void invoke("dock_app_click", { id: app.id, icon, genie: genieOn }).catch(() => undefined);
    },
    [genieOn],
  );

  // ------------------------------------------------------------- detach the music player
  const islandOn = settings["island.enabled"] !== "0" && settings["app.mode"] !== "pet";
  const onPillDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    const pill = e.currentTarget.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY };
    const grab = { grabX: e.clientX - pill.left, grabY: e.clientY - pill.top };
    // Keep pointer events while it's held, even outside the bar.
    setDragging(true);
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DETACH_PX) return;
      moved = true;
      done();
      void invoke("dock_player_detach", grab).catch(() => undefined);
    };
    let moved = false;
    const done = (ev?: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", done);
      window.removeEventListener("pointercancel", done);
      setDragging(false);
      // A plain click (no drag): open Now Playing in the island, with lyrics.
      if (!moved && ev?.type === "pointerup" && islandOn) void emitTo("island", "island://open", { page: "media" }).catch(() => undefined);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", done);
    window.addEventListener("pointercancel", done);
  }, [islandOn]);

  const openAppMenu = useCallback((app: DockApp, x: number, y: number) => openMenu("app", x, y, app.id), [openMenu]);

  const openLauncher = useCallback(() => {
    const s = engine.shape;
    const f = frame.current;
    const [x, y] = toPhys(f.side, f.lh, s.x0 + 6, s.y0);
    void invoke("dock_toggle_launcher", { x, y }).catch(() => undefined);
  }, [engine]);

  const onStartResize = useCallback(
    (w: number, handleX: number, done: boolean) => {
      setStartWidthLive(done ? null : w);
      setDragging(!done);
      if (done) set("dock.startWidth", String(w));
      engine.setResizeX(done ? null : handleX);
    },
    [set, engine],
  );

  const colorfulStats = theme.id === "oat" || theme.id === "porcelain" || theme.id === "obsidian" || theme.id === "glass";
  const vars = { ...themeVars(theme), "--d-upright": uprightTransform(side) } as CSSProperties;
  // Tooltip: just beyond the bar's inner face, beside the icon.
  const tipLift = 14 + (bulgeOn ? BUMP_LIFT : 0) + (magnifyOn ? 26 : 0);
  const [tipX, tipY] = tip ? toPhys(side, lh, tip.x, barTop - tipLift) : [0, 0];
  const tipShift = side === "left" ? "translate(0, -50%)" : side === "right" ? "translate(-100%, -50%)" : "translate(-50%, -100%)";

  return (
    <div
      className="dock-root"
      style={vars}
      data-theme={theme.id}
      data-side={side}
      onContextMenu={(e) => e.preventDefault()}
      onPointerMove={magnifyOn ? onRootPointer : undefined}
      onPointerLeave={magnifyOn ? () => mag.point(null) : undefined}
    >
      <div className="absolute left-0 top-0" style={{ width: lw, height: lh, transform: frameTransform(side, lh), transformOrigin: "0 0" }}>
      <div
        ref={stageRef}
        className="absolute inset-0"
        style={{
          transform: hidden ? `translateY(${HIDE_SHIFT}px)` : "translateY(0)",
          transition: reducedMotion ? "none" : "transform 380ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      >
      <canvas ref={canvasRef} className="dock-canvas" aria-hidden />

      <div className="pointer-events-none absolute inset-x-0 flex justify-center" style={{ bottom: BOTTOM_GAP }}>
        <div
          ref={barRef}
          className="dock-bar"
          data-fallback={fallback}
          data-magnify={magnifyOn || undefined}
          role="toolbar"
          aria-label={t("dock.label")}
          onContextMenu={(e) => {
            // Anywhere that isn't a control of its own: the dock menu.
            const t = e.target as HTMLElement;
            if (!t.closest("button, [role=separator], [data-own-menu]")) openMenu("bar", e.clientX, e.clientY);
          }}
        >
          <div className="mx-[2px] flex shrink-0">
            <StartSlot
              width={startWidth}
              petKind={settings["pet.main"]}
              image={settings["dock.startImage"]}
              fit={settings["dock.startFit"] === "whole" ? "whole" : "fill"}
              reducedMotion={reducedMotion}
              onClick={openLauncher}
              onContextMenu={(x, y) => openMenu("start", x, y)}
              onResize={onStartResize}
              resizable={!vertical}
            />
          </div>

          <Reorder.Group
            as="div"
            axis="x"
            values={shownOrder}
            onReorder={(v: string[]) => setOrder((o) => [...v, ...o.slice(v.length)])}
            className="flex items-center"
          >
            <AnimatePresence initial={false}>
              {shownOrder.map((id) => {
                const app = byId.get(id);
                if (!app) return null;
                return (
                  <Reorder.Item
                    as="div"
                    key={id}
                    value={id}
                    data-mag-slot
                    className="flex w-[40px] shrink-0 justify-center"
                    initial={{ width: 0, opacity: 0, scale: 0.4 }}
                    animate={{ width: 40, opacity: 1, scale: 1 }}
                    exit={{ width: 0, opacity: 0, scale: 0.4 }}
                    transition={{ type: "spring", stiffness: 480, damping: 36 }}
                    whileDrag={{ scale: 1.12, zIndex: 5 }}
                    // shortcut: drag-to-reorder follows screen axes, which a turned side dock doesn't; reorder on the bottom dock.
                    dragListener={!vertical}
                    onDragStart={() => {
                      dragMoved.current = true;
                      setDragging(true);
                      setTip(null);
                    }}
                    onDragEnd={() => {
                      setDragging(false);
                      window.setTimeout(() => (dragMoved.current = false), 0);
                      void invoke("dock_pins_reorder", { order }).catch(() => undefined);
                    }}
                  >
                    <AppIcon app={app} reducedMotion={reducedMotion} onActivate={activate} onContextMenu={openAppMenu} onHover={onHover} />
                  </Reorder.Item>
                );
              })}
            </AnimatePresence>
          </Reorder.Group>

          <div className="flex items-center">
            <AnimatePresence initial={false}>
              {running.slice(0, runCap).map((app) => (
                <motion.div
                  key={app.id}
                  data-mag-slot
                  className="flex w-[40px] shrink-0 justify-center overflow-visible"
                  initial={{ width: 0, opacity: 0, scale: 0.4 }}
                  animate={{ width: 40, opacity: 1, scale: 1 }}
                  exit={{ width: 0, opacity: 0, scale: 0.4 }}
                  transition={{ type: "spring", stiffness: 480, damping: 36 }}
                >
                  <AppIcon app={app} reducedMotion={reducedMotion} onActivate={activate} onContextMenu={openAppMenu} onHover={onHover} />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>

          {overflow.length > 0 && (
            <button
              type="button"
              className="dock-item dock-num w-[40px] shrink-0 text-[12.5px] font-semibold"
              aria-label={t("bar.more", { n: overflow.length })}

              title={t("bar.more", { n: overflow.length })}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                openMenu("more", r.left + r.width / 2, r.top + r.height / 2);
              }}
            >
              +{overflow.length}
            </button>
          )}

          <span className="dock-divider" aria-hidden />

          {bar ? (
            <>
              <div className="flex shrink-0 justify-center">
                <SearchField onOpen={openLauncher} label={t("search.placeholder")} />
              </div>
              <AnimatePresence initial={false}>
                {media.available && settings["dock.playerDetached"] !== "1" && (
                  <motion.div
                    key="music"
                    className="ms-1 flex shrink-0 justify-center overflow-hidden"
                    initial={{ width: 0, opacity: 0 }}
                    animate={{ width: 236, opacity: 1 }}
                    exit={{ width: 0, opacity: 0 }}
                    transition={{ type: "spring", stiffness: 420, damping: 38 }}
                  >
                    <MusicPill media={media} send={send} onBodyPointerDown={onPillDown} />
                  </motion.div>
                )}
              </AnimatePresence>
              {settings["dock.weather"] !== "0" && (
                <div className="ms-1 flex shrink-0">
                  <WeatherChip units={settings["weather.units"]} onOpen={(x, y) => openMenu("weather", x, y)} />
                </div>
              )}
              <div className="ms-1 flex shrink-0">
                <StatPills stats={stats} colorful={colorfulStats} onStats={(tab, x, y) => openMenu("stats", x, y, tab)} onVolume={(x, y) => openMenu("volume", x, y)} />
              </div>
              <NetGlyph wifi={net} label={t("net.glyph")} onOpen={(x, y) => openMenu("tray", x, y)} />
              <TrayButton open={false} label={t("tray.label")} onOpen={(x, y) => openMenu("tray", x, y)} />
              <Clock onClick={(x, y) => openMenu("calendar", x, y)} />
              <ShowDesktop label={t("bar.showDesktop")} />
            </>
          ) : (
            <TrayButton open={false} label={t("tray.label")} onOpen={(x, y) => openMenu("tray", x, y)} />
          )}
        </div>
      </div>
      </div>
      </div>

      {/* Tooltip */}
      <AnimatePresence>
        {tip && !menu && (
          <motion.div
            key={tip.app.id}
            className="dock-tooltip"
            style={{ left: tipX, top: tipY, translate: tipShift }}
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
            transition={{ type: "spring", stiffness: 600, damping: 36 }}
          >
            {tip.app.name}
            {tip.app.windows.length > 1 && <span style={{ opacity: 0.6 }}> · {tip.app.windows.length}</span>}
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}

// ------------------------------------------------------------------ helpers

function luma([r, g, b]: [number, number, number]): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Average brightness of one row (at fraction `at` of the height) of an RGBA image. */
function rowLuma(px: Uint8Array, w: number, h: number, at: number): number {
  const row = Math.min(h - 1, Math.max(0, Math.round(at * (h - 1))));
  let sum = 0;
  for (let x = 0, i = row * w * 4; x < w; x++, i += 4) sum += luma([px[i]! / 255, px[i + 1]! / 255, px[i + 2]! / 255]);
  return w > 0 ? sum / w : 0.4;
}

/** Average brightness of the wallpaper strip behind the bar (0..1). */
function stripLuma(bitmap: ImageBitmap, m: ReturnType<typeof wallMapping>, s: Pick<ShapeState, "x0" | "y0" | "x1" | "y1">): number {
  try {
    const W = 96;
    const H = Math.max(1, Math.round((bitmap.height / bitmap.width) * W));
    const c = new OffscreenCanvas(W, H);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return 0.4;
    ctx.drawImage(bitmap, 0, 0, W, H);
    const y = s.y0 + (s.y1 - s.y0) / 2;
    const u0 = s.x0 * m.a[0] + m.b[0];
    const u1 = s.x1 * m.a[0] + m.b[0];
    const v = y * m.a[1] + m.b[1];
    const wrap = (t: number) => (m.tile ? t - Math.floor(t) : Math.min(1, Math.max(0, t)));
    const row = Math.min(H - 1, Math.max(0, Math.round(wrap(v) * (H - 1))));
    const a = Math.round(wrap(Math.min(u0, u1)) * (W - 1));
    const b = Math.round(wrap(Math.max(u0, u1)) * (W - 1));
    const data = ctx.getImageData(Math.min(a, b), row, Math.max(1, Math.abs(b - a)), 1).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += luma([data[i]! / 255, data[i + 1]! / 255, data[i + 2]! / 255]);
    return sum / Math.max(1, data.length / 4);
  } catch {
    return 0.4;
  }
}
