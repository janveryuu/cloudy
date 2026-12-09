import { LiquidShape, type ShapeState, type WallMapping } from "./LiquidShape";
import { hexToRgb, type DockTheme } from "./themes";
import { Spring } from "./useDock";

export const BUMP_HALF_W = 48;
export const BUMP_LIFT = 9;
const THEME_FADE_MS = 300;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

type Look = Pick<ShapeState, "fill" | "glass" | "highlight" | "shadow">;

/**
 * Owns the dock body's animation outside React: springs for the liquid
 * bulge, the theme cross-fade and the WebGL renderer. React tells it what
 * changed; it draws on demand and runs a frame loop only while something is
 * still moving, so a resting dock costs nothing.
 */
export class DockEngine {
  readonly shape: ShapeState = {
    x0: 0,
    y0: 0,
    x1: 0,
    y1: 0,
    radius: 24,
    bumpX: 0,
    bumpAmt: 0,
    bumpHalfW: BUMP_HALF_W,
    bumpLift: BUMP_LIFT,
    fill: [0.91, 0.89, 0.84],
    glass: 0,
    highlight: 0.7,
    shadow: 0.22,
  };
  private renderer: LiquidShape | null = null;
  private x = new Spring(0, 420, 36);
  private amt = new Spring(0, 260, 30);
  private fade: { t0: number; from: Look; to: Look } | null = null;
  private raf = 0;
  private last = 0;
  private themed = false;
  private cursor: { x: number; y: number } | null = null;
  private resizeX: number | null = null;
  private bulgeEnabled = true;
  private suppressed = false;

  /** Returns false when WebGL2 is unavailable. */
  attach(canvas: HTMLCanvasElement): boolean {
    const r = new LiquidShape(canvas);
    if (!r.init()) {
      r.dispose();
      return false;
    }
    this.renderer = r;
    return true;
  }

  detach() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.renderer?.dispose();
    this.renderer = null;
  }

  resize(cssW: number, cssH: number, dpr: number) {
    this.renderer?.resize(cssW, cssH, dpr);
    this.draw();
  }

  setWallpaper(bitmap: ImageBitmap | null, mapping: WallMapping) {
    this.renderer?.setWallpaper(bitmap, mapping);
    this.draw();
  }

  setSide(side: number) {
    this.renderer?.setSide(side);
    this.draw();
  }

  setBackdrop(px: Uint8Array, w: number, h: number) {
    this.renderer?.setBackdrop(px, w, h);
    this.draw();
  }

  draw() {
    this.renderer?.draw(this.shape);
  }

  setTheme(t: DockTheme) {
    const s = this.shape;
    const glass = t.id === "glass";
    const to: Look = { fill: glass ? s.fill : hexToRgb(t.fill), glass: glass ? 1 : 0, highlight: t.highlight, shadow: t.shadow };
    if (!this.themed) {
      // First theme: no fade from the placeholder colours.
      this.themed = true;
      Object.assign(s, to, { fill: glass ? hexToRgb("#e9e2d5") : to.fill });
      this.draw();
      return;
    }
    this.fade = { t0: performance.now(), from: { fill: [...s.fill] as [number, number, number], glass: s.glass, highlight: s.highlight, shadow: s.shadow }, to };
    this.kick();
  }

  setRect(x0: number, y0: number, x1: number, y1: number) {
    const s = this.shape;
    s.x0 = x0;
    s.y0 = y0;
    s.x1 = x1;
    s.y1 = y1;
    this.x.target = this.clampBump(this.x.target);
    this.draw();
    this.updateBulge();
  }

  setCursor(c: { x: number; y: number } | null) {
    this.cursor = c;
    this.updateBulge();
  }

  /** Stretch handle x while dragging the Start button, or null. */
  setResizeX(x: number | null) {
    this.resizeX = x;
    this.updateBulge();
  }

  setBulgeEnabled(on: boolean) {
    this.bulgeEnabled = on;
    this.updateBulge();
  }

  /** Menus open: keep the outline calm. */
  setSuppressed(on: boolean) {
    this.suppressed = on;
    this.updateBulge();
  }

  get bulging(): boolean {
    return this.amt.target > 0;
  }

  /** Keep the bulge over the straight top edge so it never spills past the rounded ends. */
  private clampBump(x: number): number {
    const s = this.shape;
    const inset = s.radius + BUMP_HALF_W * 0.9;
    return s.x1 - s.x0 > inset * 2 ? Math.min(Math.max(x, s.x0 + inset), s.x1 - inset) : (s.x0 + s.x1) / 2;
  }

  private updateBulge() {
    const s = this.shape;
    const c = this.cursor;
    const px = this.resizeX ?? c?.x ?? null;
    const over = this.resizeX !== null || (!!c && c.x >= s.x0 - 6 && c.x <= s.x1 + 6 && c.y >= s.y0 - 22 && c.y <= s.y1 + 10);
    const want = this.bulgeEnabled && over && !this.suppressed && s.x1 > s.x0;
    if (want && px !== null) {
      const clamped = this.clampBump(px);
      // Rising from flat: start under the cursor instead of sliding in.
      if (this.amt.value < 0.04) this.x.snap(clamped);
      this.x.target = clamped;
    }
    const target = want ? 1 : 0;
    if (target !== this.amt.target || (want && Math.abs(this.x.target - this.x.value) > 0.01)) {
      this.amt.target = target;
      this.kick();
    }
  }

  private kick() {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number) => {
    const dt = Math.min(0.05, (now - (this.last || now)) / 1000);
    this.last = now;
    const s = this.shape;
    let busy = this.x.step(dt);
    busy = this.amt.step(dt) || busy;
    s.bumpX = this.x.value;
    s.bumpAmt = Math.max(0, this.amt.value);
    const f = this.fade;
    if (f) {
      const t = Math.min(1, (now - f.t0) / THEME_FADE_MS);
      const k = easeOut(t);
      s.fill = [lerp(f.from.fill[0], f.to.fill[0], k), lerp(f.from.fill[1], f.to.fill[1], k), lerp(f.from.fill[2], f.to.fill[2], k)];
      s.glass = lerp(f.from.glass, f.to.glass, k);
      s.highlight = lerp(f.from.highlight, f.to.highlight, k);
      s.shadow = lerp(f.from.shadow, f.to.shadow, k);
      if (t < 1) busy = true;
      else this.fade = null;
    }
    this.draw();
    if (busy) {
      this.raf = requestAnimationFrame(this.frame);
    } else {
      this.raf = 0;
      this.last = 0;
    }
  };
}
