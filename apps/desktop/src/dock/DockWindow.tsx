import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AnimatePresence, motion, Reorder } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, ImagePlus, LogOut, Maximize2, Minimize2, PawPrint, Pin, PinOff, Plus, Power, RotateCcw, Sparkles, X } from "lucide-react";
import "./dock.css";
import { useSettings } from "../lib/settings";
import { useMedia } from "../lib/media";
import { isTauri } from "../lib/agents";
import { DOCK_THEMES, dockTheme, glassVariant, hexToRgb, themeVars, type DockTheme } from "./themes";
import { wallMapping, type ShapeState } from "./LiquidShape";
import { BUMP_LIFT, DockEngine } from "./engine";
import { useDockApps, useDockStats, useOverlayCursor, useOverlayPress, usePrefersReducedMotion, type CursorPayload, type DockApp } from "./useDock";
import { AppIcon } from "./AppIcon";
import { StartSlot } from "./StartSlot";
import { Clock, MusicPill, SearchField, ShowDesktop, StatPills } from "./Widgets";

/** Gap between the bar and the bottom of the screen (CSS px). */
const BOTTOM_GAP = 8;
const BAR_H = 48;
const MENU_W = 236;

type MenuSpec = { kind: "app"; app: DockApp; x: number } | { kind: "start"; x: number } | { kind: "bar"; x: number };

interface WallpaperInfo {
  hasImage: boolean;
  position: string;
  color: string;
  monitor: [number, number, number, number];
  version: string;
}

export function DockWindow() {
  const [settings, set] = useSettings();
  const apps = useDockApps();
  const stats = useDockStats();
  const { media, send } = useMedia();
  const reducedMotion = usePrefersReducedMotion();
  const [wallLuma, setWallLuma] = useState(0.4);
  const base = dockTheme(settings["dock.theme"]);
  const theme = glassVariant(base, wallLuma);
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
  useEffect(() => engine.setSuppressed(!!menu), [engine, menu]);

  // ------------------------------------------------------------- hitboxes
  const publishHitboxes = useCallback(() => {
    if (!isTauri()) return;
    const s = engine.shape;
    const boxes: { x: number; y: number; width: number; height: number }[] = [];
    if (dragging) {
      boxes.push({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight });
    } else {
      boxes.push({ x: s.x0 - 2, y: s.y0 - 4, width: s.x1 - s.x0 + 4, height: s.y1 - s.y0 + 6 });
      const m = menuRef.current?.getBoundingClientRect();
      if (m) boxes.push({ x: m.left - 4, y: m.top - 4, width: m.width + 8, height: m.height + 8 });
    }
    void invoke("set_hitboxes", { hitboxes: boxes }).catch(() => undefined);
  }, [engine, dragging]);

  // The shape follows the content on every frame it changes (incl. while
  // icons animate in or out), so outline and content never drift apart.
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      engine.setRect(r.left, r.top, r.right, r.bottom);
      setBarTopFromBottom(Math.round(window.innerHeight - r.top));
      publishHitboxes();
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [engine, publishHitboxes]);

  useEffect(() => {
    publishHitboxes();
  }, [menu, publishHitboxes]);

  // ------------------------------------------------------------- liquid bulge
  useOverlayCursor(useCallback((p: CursorPayload) => engine.setCursor(p.x < -9000 ? null : { x: p.x, y: p.y }), [engine]));

  // ------------------------------------------------------------- wallpaper (glass)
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

  const activate = useCallback((app: DockApp) => {
    if (dragMoved.current) return;
    void invoke("dock_app_click", { id: app.id }).catch(() => undefined);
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

  const vars = themeVars(theme) as CSSProperties;
  const colorfulStats = theme.id === "oat" || theme.id === "porcelain" || theme.id === "obsidian" || theme.id === "glass";

  return (
    <div className="dock-root" style={vars} data-theme={theme.id} onContextMenu={(e) => e.preventDefault()}>
      <canvas ref={canvasRef} className="dock-canvas" aria-hidden />

      <div className="pointer-events-none absolute inset-x-0 flex justify-center" style={{ bottom: BOTTOM_GAP }}>
        <div
          ref={barRef}
          className="dock-bar"
          data-fallback={fallback}
          role="toolbar"
          aria-label="Cloudy dock"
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
            values={order}
            onReorder={setOrder}
            className="flex items-center"
          >
            <AnimatePresence initial={false}>
              {order.map((id) => {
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
              {running.map((app) => (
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

          <span className="dock-divider" aria-hidden />

          <div className="mx-[2px] flex shrink-0">
            <SearchField onOpen={openLauncher} />
          </div>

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
                <MusicPill media={media} send={send} />
              </motion.div>
            )}
          </AnimatePresence>

          <div className="mx-[2px] flex shrink-0">
            <StatPills stats={stats} colorful={colorfulStats} />
          </div>

          <Clock onClick={() => void invoke("dock_open_notifications").catch(() => undefined)} />
          <ShowDesktop />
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
              width: MENU_W,
              left: Math.min(Math.max(menu.x - MENU_W / 2, 8), window.innerWidth - MENU_W - 8),
              bottom: barTopFromBottom + 12,
              transformOrigin: "50% 100%",
            }}
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.1 } }}
            transition={{ type: "spring", stiffness: 520, damping: 34 }}
            onAnimationComplete={publishHitboxes}
          >
            {menu.kind === "app" && <AppMenu app={byId.get(menu.app.id) ?? menu.app} close={closeMenu} />}
            {menu.kind === "start" && <StartMenu settings={settings} set={set} close={closeMenu} />}
            {menu.kind === "bar" && <BarMenu theme={base} set={set} bulge={settings["dock.bulge"] !== "0"} close={closeMenu} />}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ------------------------------------------------------------------ menus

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

function AppMenu({ app, close }: { app: DockApp; close: () => void }) {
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
      <MenuItem icon={<Plus size={14} />} label={app.running ? "Open new window" : "Open"} onClick={() => act("new")} />
      {app.pinned ? <MenuItem icon={<PinOff size={14} />} label="Unpin from dock" onClick={() => act("unpin")} /> : <MenuItem icon={<Pin size={14} />} label="Pin to dock" onClick={() => act("pin")} />}
      {app.running && <MenuItem icon={<X size={14} />} label={app.windows.length > 1 ? "Close all windows" : "Close window"} onClick={() => act("close")} />}
    </>
  );
}

function StartMenu({ settings, set, close }: { settings: ReturnType<typeof useSettings>[0]; set: ReturnType<typeof useSettings>[1]; close: () => void }) {
  const hasImage = settings["dock.startImage"] !== "";
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  return (
    <>
      <MenuItem
        icon={<ImagePlus size={14} />}
        label={picking ? "Choosing…" : "Choose image or GIF…"}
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
      <MenuItem icon={<Maximize2 size={14} />} label="Fill" checked={settings["dock.startFit"] !== "whole"} disabled={!hasImage} onClick={() => set("dock.startFit", "fill")} />
      <MenuItem icon={<Minimize2 size={14} />} label="Whole image" checked={settings["dock.startFit"] === "whole"} disabled={!hasImage} onClick={() => set("dock.startFit", "whole")} />
      {hasImage && (
        <MenuItem
          icon={<PawPrint size={14} />}
          label="Show my pet instead"
          onClick={() => {
            set("dock.startImage", "");
            close();
          }}
        />
      )}
      <Sep />
      <MenuItem
        icon={<RotateCcw size={14} />}
        label="Reset size"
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

function BarMenu({ theme, set, bulge, close }: { theme: DockTheme; set: ReturnType<typeof useSettings>[1]; bulge: boolean; close: () => void }) {
  return (
    <>
      <p className="px-2.5 pb-1.5 pt-1.5 text-[11px] font-semibold" style={{ opacity: 0.6 }}>
        Theme · {theme.label}
      </p>
      <div className="grid grid-cols-5 gap-1.5 px-2 pb-2" role="radiogroup" aria-label="Dock theme">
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
      <MenuItem icon={<Sparkles size={14} />} label="Liquid bulge" checked={bulge} onClick={() => set("dock.bulge", bulge ? "0" : "1")} />
      <Sep />
      <MenuItem
        icon={<Power size={14} />}
        label="Turn off dock"
        onClick={() => {
          close();
          set("dock.enabled", "0");
        }}
      />
      <MenuItem
        icon={<LogOut size={14} />}
        label="Restore taskbar and quit"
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
