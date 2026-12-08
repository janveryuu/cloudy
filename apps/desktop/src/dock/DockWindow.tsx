import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AnimatePresence, motion, Reorder } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AppWindow, Check, ImagePlus, LogOut, Maximize2, Minimize2, PawPrint, Pin, PinOff, Plus, Power, RotateCcw, Sparkles, X } from "lucide-react";
import "./dock.css";
import { useSettings } from "../lib/settings";
import { useT, type StringKey } from "../lib/i18n";
import { useMedia } from "../lib/media";
import { isTauri } from "../lib/agents";
import { DOCK_THEMES, dockTheme, glassVariant, hexToRgb, themeVars, type DockTheme } from "./themes";
import { wallMapping, type ShapeState } from "./LiquidShape";
import { BUMP_LIFT, DockEngine } from "./engine";
import { useDockApps, useDockStats, useOverlayCursor, useOverlayPress, usePrefersReducedMotion, useTrayIcons, type CursorPayload, type DockApp, type TrayItem } from "./useDock";
import { AppIcon } from "./AppIcon";
import { StartSlot } from "./StartSlot";
import { Clock, MusicPill, SearchField, ShowDesktop, StatPills, TrayButton, useArtTint } from "./Widgets";

/** Gap between the bar and the bottom of the screen (CSS px). */
const BOTTOM_GAP = 8;
const BAR_H = 48;
const MENU_W = 236;
/** How far the bar slides down when auto-hidden (CSS px). */
const HIDE_SHIFT = BAR_H + BOTTOM_GAP + 24;
/** Pointer travel that turns a press on the music pill into a detach. */
const DETACH_PX = 12;
/** How long the cursor must be away before an auto-hidden bar slides off. */
const HIDE_DELAY_MS = 600;

type T = (k: StringKey, v?: Record<string, string | number>) => string;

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

type MenuSpec = { kind: "app"; app: DockApp; x: number } | { kind: "start"; x: number } | { kind: "bar"; x: number } | { kind: "tray"; x: number } | { kind: "more"; x: number };

/** Tray popover: icons per row and cell size (CSS px). */
const TRAY_COLS = 5;
const TRAY_CELL = 40;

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
  const stats = useDockStats();
  const tray = useTrayIcons();
  const { media, send } = useMedia();
  const reducedMotion = usePrefersReducedMotion();
  const [wallLuma, setWallLuma] = useState(0.4);
  const base = dockTheme(settings["dock.theme"]);
  const artTint = useArtTint(media.artwork);
  const ambience = settings["dock.ambience"] !== "0" && media.available && media.playing ? artTint : null;
  const theme = withAmbience(glassVariant(base, wallLuma), ambience);
  const clear = settings["dock.clear"] === "1";
  const autohide = settings["dock.autohide"] === "1";
  const genieOn = settings["dock.genie"] !== "0" && !reducedMotion;
  const bulgeOn = settings["dock.bulge"] !== "0" && !reducedMotion;
  const [startWidthLive, setStartWidthLive] = useState<number | null>(null);
  const startWidth = startWidthLive ?? (Number(settings["dock.startWidth"]) || 48);

  const [engine] = useState(() => new DockEngine());
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const [menu, setMenu] = useState<MenuSpec | null>(null);
  const [dragging, setDragging] = useState(false);
  const [tip, setTip] = useState<{ app: DockApp; x: number } | null>(null);
  /** Distance from the window bottom to the bar's top edge (for menus/tooltips). */
  const [barTopFromBottom, setBarTopFromBottom] = useState(BOTTOM_GAP + BAR_H);
  const [hiddenState, setHidden] = useState(false);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const keepShown = !!menu || dragging || launcherOpen;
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
  useEffect(() => engine.setSuppressed(!!menu || hidden), [engine, menu, hidden]);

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
      boxes.push({ x: s.x0 - 2, y: s.y0 - 4, width: s.x1 - s.x0 + 4, height: s.y1 - s.y0 + 6 });
      const m = menuRef.current?.getBoundingClientRect();
      if (m) boxes.push({ x: m.left - 4, y: m.top - 4, width: m.width + 8, height: m.height + 8 });
    }
    void invoke("set_hitboxes", { hitboxes: boxes }).catch(() => undefined);
  }, [engine, dragging, hidden]);

  // Where each icon sits (as if showing), so a window minimised from its title
  // bar can pour into the right one. Coalesced: layout settles in bursts.
  const iconsTimer = useRef(0);
  const publishIcons = useCallback(() => {
    if (!isTauri() || iconsTimer.current) return;
    iconsTimer.current = window.setTimeout(() => {
      iconsTimer.current = 0;
      const dy = stageRef.current?.getBoundingClientRect().top ?? 0;
      const rects: [string, [number, number, number, number]][] = [];
      barRef.current?.querySelectorAll<HTMLElement>("[data-app-id]").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width > 8) rects.push([el.dataset.appId!, [r.left + 4, r.top - dy + 4, r.width - 8, r.height - 8]]);
      });
      void invoke("dock_icon_rects", { rects }).catch(() => undefined);
    }, 160);
  }, []);
  useEffect(() => publishIcons(), [apps, publishIcons]);
  useEffect(() => () => window.clearTimeout(iconsTimer.current), []);

  // The shape follows the content on every frame it changes (incl. while
  // icons animate in or out), so outline and content never drift apart.
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const measure = () => {
      // Relative to the stage, which slides as a whole when auto-hiding.
      const r = el.getBoundingClientRect();
      const st = stageRef.current?.getBoundingClientRect();
      const dy = st ? st.top : 0;
      engine.setRect(r.left, r.top - dy, r.right, r.bottom - dy);
      setBarTopFromBottom(Math.round(window.innerHeight - (r.top - dy)));
      publishHitboxes();
      publishIcons();
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [engine, publishHitboxes, publishIcons]);

  useEffect(() => {
    publishHitboxes();
  }, [menu, publishHitboxes]);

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
      const onScreen = p.x >= 0 && p.x <= window.innerWidth;
      const atEdge = onScreen && p.y >= window.innerHeight - 3;
      const overBar = p.x >= s.x0 - 24 && p.x <= s.x1 + 24 && p.y >= s.y0 - 40 && p.y <= window.innerHeight + 2;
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

  // ------------------------------------------------------------- liquid bulge
  useOverlayCursor(
    useCallback(
      (p: CursorPayload) => {
        engine.setCursor(p.x < -9000 ? null : { x: p.x, y: p.y });
        onEdge(p);
      },
      [engine, onEdge],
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
      setWallLuma(bitmap ? stripLuma(bitmap, mapping, engine.shape) : luma(hexToRgb(info.color)));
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
        if (n++ % 15 === 0) setWallLuma(rowLuma(px, w, h, (engine.shape.y0 + engine.shape.y1) / 2 / Math.max(1, window.innerHeight)));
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

  // ------------------------------------------------------------- menus
  const closeMenu = useCallback(() => setMenu(null), []);
  const onPress = useCallback((p: CursorPayload) => {
    const m = menuRef.current?.getBoundingClientRect();
    if (!m || p.x < m.left || p.x > m.right || p.y < m.top || p.y > m.bottom) setMenu(null);
  }, []);
  useOverlayPress(onPress, !!menu);

  // ------------------------------------------------------------- tooltips
  const tipTimer = useRef(0);
  const tipShownAt = useRef(0);
  const onHover = useCallback((app: DockApp | null, x: number) => {
    window.clearTimeout(tipTimer.current);
    if (!app) {
      setTip((t) => {
        if (t) tipShownAt.current = performance.now();
        return null;
      });
      return;
    }
    const warm = performance.now() - tipShownAt.current < 600;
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
  const onPillDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    const pill = e.currentTarget.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY };
    const grab = { grabX: e.clientX - pill.left, grabY: e.clientY - pill.top };
    // Keep pointer events while it's held, even outside the bar.
    setDragging(true);
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DETACH_PX) return;
      done();
      void invoke("dock_player_detach", grab).catch(() => undefined);
    };
    const done = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", done);
      window.removeEventListener("pointercancel", done);
      setDragging(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", done);
    window.addEventListener("pointercancel", done);
  }, []);
  const openAppMenu = useCallback((app: DockApp, x: number) => setMenu({ kind: "app", app, x }), []);

  const openLauncher = useCallback(() => {
    const r = barRef.current?.getBoundingClientRect();
    void invoke("dock_toggle_launcher", { anchorX: r ? r.left + 6 : 0 }).catch(() => undefined);
  }, []);

  const onStartResize = useCallback(
    (w: number, handleX: number, done: boolean) => {
      setStartWidthLive(done ? null : w);
      setDragging(!done);
      if (done) set("dock.startWidth", String(w));
      engine.setResizeX(done ? null : handleX);
    },
    [set, engine],
  );

  const gridCount = menu?.kind === "tray" ? tray.length : menu?.kind === "more" ? overflow.length : 0;
  const menuWidth = menu?.kind === "tray" || menu?.kind === "more" ? Math.min(TRAY_COLS, Math.max(gridCount, 3)) * TRAY_CELL + 12 : MENU_W;
  const vars = themeVars(theme) as CSSProperties;
  const colorfulStats = theme.id === "oat" || theme.id === "porcelain" || theme.id === "obsidian" || theme.id === "glass";

  return (
    <div className="dock-root" style={vars} data-theme={theme.id} onContextMenu={(e) => e.preventDefault()}>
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
          role="toolbar"
          aria-label={t("dock.label")}
          onContextMenu={(e) => {
            // Anywhere that isn't a control of its own: the dock menu.
            const t = e.target as HTMLElement;
            if (!t.closest("button, [role=separator], [data-own-menu]")) setMenu({ kind: "bar", x: e.clientX });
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
              onContextMenu={(x) => setMenu({ kind: "start", x })}
              onResize={onStartResize}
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
                    className="flex w-[40px] shrink-0 justify-center"
                    initial={{ width: 0, opacity: 0, scale: 0.4 }}
                    animate={{ width: 40, opacity: 1, scale: 1 }}
                    exit={{ width: 0, opacity: 0, scale: 0.4 }}
                    transition={{ type: "spring", stiffness: 480, damping: 36 }}
                    whileDrag={{ scale: 1.12, zIndex: 5 }}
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
              aria-expanded={menu?.kind === "more"}
              title={t("bar.more", { n: overflow.length })}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                const x = r.left + r.width / 2;
                setMenu((m) => (m?.kind === "more" ? null : { kind: "more", x }));
              }}
            >
              +{overflow.length}
            </button>
          )}

          <span className="dock-divider" aria-hidden />

          <AnimatePresence initial={false}>
            {!clear && (
              <motion.div
                key="search"
                className="flex shrink-0 justify-center overflow-hidden"
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: 180, opacity: 1 }}
                exit={{ width: 0, opacity: 0 }}
                transition={{ type: "spring", stiffness: 420, damping: 38 }}
              >
                <SearchField onOpen={openLauncher} label={t("search.placeholder")} />
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {media.available && settings["dock.playerDetached"] !== "1" && (
              <motion.div
                key="music"
                className="flex shrink-0 justify-center overflow-hidden"
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: 244, opacity: 1 }}
                exit={{ width: 0, opacity: 0 }}
                transition={{ type: "spring", stiffness: 420, damping: 38 }}
              >
                <MusicPill media={media} send={send} onBodyPointerDown={onPillDown} />
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {!clear && (
              <motion.div
                key="stats"
                className="flex shrink-0 justify-center overflow-hidden"
                initial={{ opacity: 0, maxWidth: 0 }}
                animate={{ opacity: 1, maxWidth: 320 }}
                exit={{ opacity: 0, maxWidth: 0 }}
                transition={{ type: "spring", stiffness: 420, damping: 38 }}
              >
                <div className="mx-[2px] flex shrink-0">
                  <StatPills stats={stats} colorful={colorfulStats} />
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {tray.length > 0 && <TrayButton open={menu?.kind === "tray"} label={t("tray.label")} onOpen={(x) => setMenu((m) => (m?.kind === "tray" ? null : { kind: "tray", x }))} />}
          <Clock onClick={() => void invoke("dock_open_notifications").catch(() => undefined)} />
          <ShowDesktop label={t("bar.showDesktop")} />
        </div>
      </div>
      </div>

      {/* Tooltip */}
      <AnimatePresence>
        {tip && !menu && (
          <motion.div
            key={tip.app.id}
            className="dock-tooltip"
            style={{ left: tip.x, bottom: barTopFromBottom + 14 + (bulgeOn ? BUMP_LIFT : 0), x: "-50%" }}
            initial={{ opacity: 0, y: 4, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
            transition={{ type: "spring", stiffness: 600, damping: 36 }}
          >
            {tip.app.name}
            {tip.app.windows.length > 1 && <span style={{ opacity: 0.6 }}> · {tip.app.windows.length}</span>}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Menus */}
      <AnimatePresence>
        {menu && (
          <motion.div
            ref={menuRef}
            key={`${menu.kind}-${menu.kind === "app" ? menu.app.id : ""}`}
            className="dock-popover p-1.5"
            role="menu"
            style={{
              width: menuWidth,
              left: Math.min(Math.max(menu.x - menuWidth / 2, 8), window.innerWidth - menuWidth - 8),
              bottom: barTopFromBottom + 12,
              transformOrigin: "50% 100%",
            }}
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.1 } }}
            transition={{ type: "spring", stiffness: 520, damping: 34 }}
            onAnimationComplete={publishHitboxes}
          >
            {menu.kind === "app" && <AppMenu t={t} app={byId.get(menu.app.id) ?? menu.app} close={closeMenu} />}
            {menu.kind === "start" && <StartMenu t={t} settings={settings} set={set} close={closeMenu} />}
            {menu.kind === "bar" && (
              <BarMenu t={t} theme={base} set={set} bulge={settings["dock.bulge"] !== "0"} maxApps={maxApps} onAddApps={openLauncher} close={closeMenu} />
            )}
            {menu.kind === "tray" && <TrayMenu t={t} items={tray} close={closeMenu} />}
            {menu.kind === "more" && (
              <div className="grid" style={{ gridTemplateColumns: `repeat(${Math.min(TRAY_COLS, Math.max(overflow.length, 3))}, ${TRAY_CELL}px)` }}>
                {overflow.map((app) => (
                  <div key={app.id} className="flex justify-center" style={{ width: TRAY_CELL }}>
                    <AppIcon
                      app={app}
                      reducedMotion={reducedMotion}
                      onActivate={(a, r) => {
                        activate(a, r);
                        closeMenu();
                      }}
                      onContextMenu={openAppMenu}
                      onHover={noHover}
                    />
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ------------------------------------------------------------------ menus

/**
 * Other apps' tray icons. Left click acts at once (a second click within the
 * double-click time sends a double-click); right click opens the app's menu.
 */
function TrayMenu({ t, items, close }: { t: T; items: TrayItem[]; close: () => void }) {
  const [hover, setHover] = useState<TrayItem | null>(null);
  const lastClick = useRef<{ key: string; at: number } | null>(null);
  const closeTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  const send = (item: TrayItem, button: "left" | "right" | "double", el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    void invoke("dock_tray_click", { key: item.key, button, x: r.left + r.width / 2, y: r.top + r.height / 2 }).catch(() => undefined);
  };
  return (
    <div>
      <div className="grid" style={{ gridTemplateColumns: `repeat(${Math.min(TRAY_COLS, Math.max(items.length, 3))}, ${TRAY_CELL}px)` }}>
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            role="menuitem"
            aria-label={item.tip || t("tray.unnamed")}
            className="dock-item"
            style={{ width: TRAY_CELL, height: TRAY_CELL - 4 }}
            onPointerEnter={() => setHover(item)}
            onPointerLeave={() => setHover((h) => (h?.key === item.key ? null : h))}
            onClick={(e) => {
              const now = performance.now();
              const prev = lastClick.current;
              window.clearTimeout(closeTimer.current);
              if (prev && prev.key === item.key && now - prev.at < 420) {
                lastClick.current = null;
                send(item, "double", e.currentTarget);
                close();
                return;
              }
              lastClick.current = { key: item.key, at: now };
              send(item, "left", e.currentTarget);
              closeTimer.current = window.setTimeout(close, 420);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              send(item, "right", e.currentTarget);
              close();
            }}
          >
            {item.icon && <img src={item.icon} alt="" width={20} height={20} draggable={false} className="pointer-events-none block" style={{ width: 20, height: 20 }} />}
          </button>
        ))}
      </div>
      <div className="truncate px-1.5 pt-1 text-[11.5px] font-medium" style={{ opacity: 0.65, minHeight: 18 }}>
        {hover ? hover.tip || t("tray.unnamed") : t("tray.hint")}
      </div>
    </div>
  );
}

function MenuItem({ icon, label, onClick, disabled, checked }: { icon?: React.ReactNode; label: string; onClick: () => void; disabled?: boolean; checked?: boolean }) {
  return (
    <button type="button" role={checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={checked} className="dock-menu-item" disabled={disabled} onClick={onClick}>
      <span className="grid w-4 place-items-center opacity-80" aria-hidden>
        {checked ? <Check size={14} /> : icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

const Sep = () => <div className="mx-2 my-1 h-px" style={{ background: "var(--d-divider)" }} />;

function AppMenu({ t, app, close }: { t: T; app: DockApp; close: () => void }) {
  const act = (action: string) => {
    close();
    void invoke("dock_app_action", { id: app.id, action }).catch(() => undefined);
  };
  return (
    <>
      <p className="truncate px-2.5 pb-1 pt-1.5 text-[11px] font-semibold" style={{ opacity: 0.6 }}>
        {app.name}
      </p>
      {app.windows.length > 1 && (
        <>
          {app.windows.slice(0, 8).map((w) => (
            <MenuItem
              key={w.hwnd}
              label={w.title}
              icon={<span className="block h-1.5 w-1.5 rounded-full" style={{ background: "currentColor", opacity: w.minimized ? 0.35 : 0.9 }} />}
              onClick={() => {
                close();
                void invoke("dock_window_focus", { hwnd: w.hwnd });
              }}
            />
          ))}
          <Sep />
        </>
      )}
      <MenuItem icon={<Plus size={14} />} label={app.running ? t("app.openNew") : t("app.open")} onClick={() => act("new")} />
      {app.pinned ? <MenuItem icon={<PinOff size={14} />} label={t("app.unpin")} onClick={() => act("unpin")} /> : <MenuItem icon={<Pin size={14} />} label={t("app.pin")} onClick={() => act("pin")} />}
      {app.running && <MenuItem icon={<X size={14} />} label={app.windows.length > 1 ? t("app.closeAll") : t("app.close")} onClick={() => act("close")} />}
    </>
  );
}

function StartMenu({ t, settings, set, close }: { t: T; settings: ReturnType<typeof useSettings>[0]; set: ReturnType<typeof useSettings>[1]; close: () => void }) {
  const hasImage = settings["dock.startImage"] !== "";
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  return (
    <>
      <MenuItem
        icon={<ImagePlus size={14} />}
        label={picking ? t("start.choosing") : t("start.choose")}
        disabled={picking}
        onClick={() => {
          setPicking(true);
          setError(null);
          invoke<string | null>("dock_pick_start_image")
            .then((name) => name && close())
            .catch((e: unknown) => setError(String(e)))
            .finally(() => setPicking(false));
        }}
      />
      <MenuItem icon={<Maximize2 size={14} />} label={t("start.fill")} checked={settings["dock.startFit"] !== "whole"} disabled={!hasImage} onClick={() => set("dock.startFit", "fill")} />
      <MenuItem icon={<Minimize2 size={14} />} label={t("start.whole")} checked={settings["dock.startFit"] === "whole"} disabled={!hasImage} onClick={() => set("dock.startFit", "whole")} />
      {hasImage && (
        <MenuItem
          icon={<PawPrint size={14} />}
          label={t("start.pet")}
          onClick={() => {
            set("dock.startImage", "");
            close();
          }}
        />
      )}
      <Sep />
      <MenuItem
        icon={<RotateCcw size={14} />}
        label={t("start.reset")}
        disabled={settings["dock.startWidth"] === "48"}
        onClick={() => {
          set("dock.startWidth", "48");
          close();
        }}
      />
      {error && <p className="px-2.5 pb-1 pt-1 text-[11.5px] leading-snug" style={{ color: "#e5484d" }}>{error}</p>}
    </>
  );
}

const MAX_APPS = ["0", "4", "6", "8", "10", "12", "16"] as const;
const noHover = () => undefined;

function BarMenu({
  t,
  theme,
  set,
  bulge,
  maxApps,
  onAddApps,
  close,
}: {
  t: T;
  theme: DockTheme;
  set: ReturnType<typeof useSettings>[1];
  bulge: boolean;
  maxApps: number;
  onAddApps: () => void;
  close: () => void;
}) {
  return (
    <>
      <p className="px-2.5 pb-1.5 pt-1.5 text-[11px] font-semibold" style={{ opacity: 0.6 }}>
        {t("bar.theme", { name: theme.label })}
      </p>
      <div className="grid grid-cols-5 gap-1.5 px-2 pb-2" role="radiogroup" aria-label={t("bar.theme", { name: theme.label })}>
        {DOCK_THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={t.id === theme.id}
            aria-label={t.label}
            title={t.label}
            onClick={() => set("dock.theme", t.id)}
            className="relative grid h-8 place-items-center rounded-[10px] outline-none transition-transform active:scale-90 focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
            style={{
              background: t.id === "glass" ? "linear-gradient(135deg, rgb(255 255 255 / 0.85), rgb(180 200 230 / 0.55))" : t.fill,
              boxShadow: `inset 0 1px 0 rgb(255 255 255 / ${t.highlight}), inset 0 0 0 1px rgb(0 0 0 / 0.08)`,
            }}
          >
            {t.id === theme.id && <Check size={13} strokeWidth={3} style={{ color: t.id === "glass" ? "#14161a" : t.text }} aria-hidden />}
          </button>
        ))}
      </div>
      <MenuItem icon={<Sparkles size={14} />} label={t("dock.bulge")} checked={bulge} onClick={() => set("dock.bulge", bulge ? "0" : "1")} />
      <MenuItem
        icon={<AppWindow size={14} />}
        label={t("bar.addApps")}
        onClick={() => {
          close();
          onAddApps();
        }}
      />
      <p className="px-2.5 pb-1.5 pt-1.5 text-[11px] font-semibold" style={{ opacity: 0.6 }}>
        {t("bar.maxApps")}
      </p>
      <div className="flex gap-1 px-2 pb-1.5" role="radiogroup" aria-label={t("bar.maxApps")}>
        {MAX_APPS.map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={String(maxApps) === v}
            onClick={() => set("dock.maxApps", v)}
            className="dock-num h-7 min-w-0 flex-1 rounded-[9px] text-[11.5px] font-semibold outline-none transition-transform active:scale-90 focus-visible:shadow-[0_0_0_2px_var(--d-accent)]"
            style={String(maxApps) === v ? { background: "var(--d-accent)", color: "var(--d-on-accent)" } : { background: "var(--d-well)" }}
          >
            {v === "0" ? t("bar.maxAll") : v}
          </button>
        ))}
      </div>
      <Sep />
      <MenuItem
        icon={<Power size={14} />}
        label={t("bar.off")}
        onClick={() => {
          close();
          set("dock.enabled", "0");
        }}
      />
      <MenuItem
        icon={<LogOut size={14} />}
        label={t("bar.quit")}
        onClick={() => {
          close();
          void invoke("dock_restore_quit");
        }}
      />
    </>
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
function stripLuma(bitmap: ImageBitmap, m: ReturnType<typeof wallMapping>, s: ShapeState): number {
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
