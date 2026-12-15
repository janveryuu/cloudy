/**
 * A living weather scene in layers: sky, stars, sun or moon (in tonight's
 * phase), clouds at three depths, rain or snow, lightning and fog. The layers
 * sit at different depths and the whole stage tilts toward the cursor, so it
 * reads as a small 3D window onto the sky.
 *
 * Built for the GPU: CSS transforms and opacity for everything but the
 * precipitation, which one canvas draws only while the scene is on screen.
 */
import { memo, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { motion, useMotionValue, useSpring, useTransform } from "motion/react";
import "./weather.css";
import type { DayPart, Sky } from "../../lib/weather";

interface Props {
  sky: Sky;
  part: DayPart;
  className?: string;
  style?: CSSProperties;
  /** Lean toward the cursor (off for small cards). */
  tilt?: boolean;
  /** 0..1 how dense rain or snow is. */
  intensity?: number;
}

type Palette = { sky: string; cloudTop: string; cloudBottom: string; shade: string };

function palette(sky: Sky, part: DayPart): Palette {
  const night = part === "night";
  const warm = part === "dawn" || part === "dusk";
  const grey = sky === "overcast" || sky === "rain" || sky === "drizzle" || sky === "fog";
  if (sky === "storm") return { sky: night ? "linear-gradient(180deg,#0b0f1c 0%,#1d2436 60%,#2b3346 100%)" : "linear-gradient(180deg,#2f3746 0%,#4d5769 55%,#6b7587 100%)", cloudTop: "#7c8494", cloudBottom: "#2f3541", shade: "rgb(10 14 24 / 0.45)" };
  if (sky === "snow") return { sky: night ? "linear-gradient(180deg,#141b33 0%,#2b3757 70%,#46557b 100%)" : "linear-gradient(180deg,#8ea4c0 0%,#c0cfe0 60%,#e6eef6 100%)", cloudTop: night ? "#a9b3cf" : "#ffffff", cloudBottom: night ? "#5b6688" : "#c3cfde", shade: "rgb(40 60 90 / 0.18)" };
  if (night) return grey ? { sky: "linear-gradient(180deg,#0c1124 0%,#1f2845 60%,#323d60 100%)", cloudTop: "#6d7698", cloudBottom: "#2f3756", shade: "rgb(0 0 0 / 0.3)" } : { sky: "linear-gradient(180deg,#040a22 0%,#0f1d48 50%,#24376e 100%)", cloudTop: "#7d87ad", cloudBottom: "#3a4369", shade: "rgb(0 0 0 / 0.3)" };
  if (warm) {
    const g = part === "dawn" ? "linear-gradient(180deg,#34488a 0%,#a76d9a 45%,#f39a7a 75%,#ffd5a6 100%)" : "linear-gradient(180deg,#24286a 0%,#8c4a86 40%,#e0687a 70%,#f8b071 100%)";
    return { sky: grey ? "linear-gradient(180deg,#56557a 0%,#9a7f92 60%,#d4a796 100%)" : g, cloudTop: "#ffe9de", cloudBottom: part === "dawn" ? "#c99db5" : "#b8789a", shade: "rgb(60 20 50 / 0.2)" };
  }
  if (sky === "fog") return { sky: "linear-gradient(180deg,#aab6c3 0%,#cdd5de 60%,#e6eaef 100%)", cloudTop: "#f3f5f8", cloudBottom: "#bcc6d2", shade: "rgb(60 70 90 / 0.12)" };
  if (grey) return { sky: sky === "overcast" ? "linear-gradient(180deg,#7f93ac 0%,#a7b6c8 55%,#ccd6e2 100%)" : "linear-gradient(180deg,#5d6d84 0%,#8494a9 55%,#aab6c5 100%)", cloudTop: sky === "overcast" ? "#f1f4f8" : "#d5dbe4", cloudBottom: sky === "overcast" ? "#a5b1c1" : "#717d8f", shade: "rgb(30 40 60 / 0.2)" };
  return { sky: "linear-gradient(180deg,#1f7be8 0%,#4aa6ff 50%,#9fd6ff 100%)", cloudTop: "#ffffff", cloudBottom: "#d6e2f1", shade: "rgb(30 60 110 / 0.16)" };
}

/** How many clouds at each depth (far, mid, near). */
function cloudCounts(sky: Sky): [number, number, number] {
  switch (sky) {
    case "clear":
      return [0, 0, 0];
    case "few":
      return [1, 1, 0];
    case "partly":
      return [2, 1, 1];
    case "fog":
      return [2, 1, 0];
    case "drizzle":
      return [3, 2, 2];
    default:
      return [3, 3, 2];
  }
}

export const WeatherScene = memo(function WeatherScene({ sky, part, className = "", style, tilt = true, intensity }: Props) {
  const pal = palette(sky, part);
  const night = part === "night";
  const showSun = !night && (sky === "clear" || sky === "few" || sky === "partly");
  const showMoon = night && (sky === "clear" || sky === "few" || sky === "partly");
  const showStars = night && (sky === "clear" || sky === "few" || sky === "partly");
  const [far, mid, near] = cloudCounts(sky);
  const precip = sky === "rain" || sky === "drizzle" || sky === "storm" || sky === "snow";

  // Tilt toward the cursor; settle back when it leaves.
  const px = useMotionValue(0);
  const py = useMotionValue(0);
  const sx = useSpring(px, { stiffness: 90, damping: 18 });
  const sy = useSpring(py, { stiffness: 90, damping: 18 });
  const rotateY = useTransform(sx, (v) => v * 9);
  const rotateX = useTransform(sy, (v) => -v * 7);

  return (
    <div
      className={`ws-root ${/\b(absolute|fixed)\b/.test(className) ? "" : "relative"} ${className}`}
      style={{ perspective: 760, background: pal.sky, ...style }}
      onPointerMove={
        tilt
          ? (e) => {
              const r = e.currentTarget.getBoundingClientRect();
              px.set((e.clientX - r.left) / r.width - 0.5);
              py.set((e.clientY - r.top) / r.height - 0.5);
            }
          : undefined
      }
      onPointerLeave={
        tilt
          ? () => {
              px.set(0);
              py.set(0);
            }
          : undefined
      }
      aria-hidden
    >
      <motion.div className="ws-stage" style={{ rotateX, rotateY }}>
        <div className="ws-layer" style={{ background: pal.sky, transform: "translateZ(-80px) scale(1.12)" }} />
        {showStars && <Stars />}
        {showSun && <Sun dim={sky === "partly"} />}
        {showMoon && <Moon />}
        <CloudBand count={far} depth={-50} scale={0.55} top={8} pal={pal} speed={150} opacity={0.75} seed={1} />
        <CloudBand count={mid} depth={-10} scale={0.8} top={20} pal={pal} speed={95} opacity={0.92} seed={2} />
        {precip && <Precip kind={sky === "snow" ? "snow" : sky === "storm" ? "storm" : sky === "drizzle" ? "drizzle" : "rain"} intensity={intensity} night={night} />}
        <CloudBand count={near} depth={40} scale={1.15} top={-6} pal={pal} speed={60} opacity={1} seed={3} />
        {sky === "fog" && <Fog />}
        {sky === "storm" && <Lightning />}
        {/* Soft vignette and a glassy top highlight. */}
        <div className="ws-layer" style={{ transform: "translateZ(60px)", background: "radial-gradient(120% 90% at 50% 0%, rgb(255 255 255 / 0.10) 0%, transparent 55%), radial-gradient(140% 120% at 50% 120%, rgb(0 0 0 / 0.28) 0%, transparent 60%)" }} />
      </motion.div>
    </div>
  );
});

function Sun({ dim }: { dim: boolean }) {
  return (
    <div className="ws-layer" style={{ transform: "translateZ(-30px)" }}>
      <div className="absolute" style={{ right: "14%", top: "10%", width: "34%", aspectRatio: "1" }}>
        <div className="ws-sun-corona absolute inset-[-40%] rounded-full" style={{ background: "radial-gradient(circle, rgb(255 232 150 / 0.55) 0%, rgb(255 200 90 / 0.22) 35%, transparent 68%)" }} />
        <div
          className="ws-sun-rays absolute inset-[-30%] rounded-full"
          style={{
            background: "repeating-conic-gradient(from 0deg, rgb(255 240 190 / 0.32) 0deg 6deg, transparent 6deg 22deg)",
            maskImage: "radial-gradient(circle, transparent 30%, #000 36%, transparent 70%)",
            WebkitMaskImage: "radial-gradient(circle, transparent 30%, #000 36%, transparent 70%)",
            opacity: dim ? 0.6 : 1,
          }}
        />
        <div
          className="absolute inset-[18%] rounded-full"
          style={{ background: "radial-gradient(circle at 38% 35%, #fffbe6 0%, #ffe27a 42%, #ffb53d 100%)", boxShadow: "0 0 40px 10px rgb(255 214 100 / 0.55), inset -6px -8px 18px rgb(230 120 20 / 0.35)" }}
        />
      </div>
    </div>
  );
}

/** Tonight's moon phase, 0 = new, 0.5 = full. */
export function moonPhase(now = Date.now()): number {
  const days = now / 86_400_000 + 2440587.5 - 2451550.1;
  const p = (days / 29.530588853) % 1;
  return p < 0 ? p + 1 : p;
}

function Moon() {
  const phase = moonPhase();
  // How far the shadow disc slides off: 0 at new (covered), 2r at full (gone).
  const lit = (1 - Math.cos(phase * 2 * Math.PI)) / 2;
  const shift = (phase < 0.5 ? -1 : 1) * lit * 100;
  const id = useId();
  return (
    <div className="ws-layer" style={{ transform: "translateZ(-30px)" }}>
      <div className="absolute" style={{ right: "16%", top: "12%", width: "22%", aspectRatio: "1" }}>
        <div className="absolute inset-[-55%] rounded-full" style={{ background: "radial-gradient(circle, rgb(220 230 255 / 0.28) 0%, transparent 62%)" }} />
        <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full overflow-visible">
          <defs>
            <radialGradient id={`${id}m`} cx="40%" cy="35%" r="70%">
              <stop offset="0%" stopColor="#fffdf3" />
              <stop offset="100%" stopColor="#d9d6c8" />
            </radialGradient>
            <mask id={`${id}k`}>
              <circle cx="50" cy="50" r="46" fill="#fff" />
              <circle cx={50 + shift} cy="47" r="47" fill="#000" />
            </mask>
          </defs>
          <circle cx="50" cy="50" r="46" fill="#1d2a52" opacity={0.55} />
          <g mask={`url(#${id}k)`} style={{ filter: "drop-shadow(0 0 10px rgb(230 238 255 / 0.65))" }}>
            <circle cx="50" cy="50" r="46" fill={`url(#${id}m)`} />
            <circle cx="36" cy="40" r="7" fill="#c9c5b5" opacity={0.55} />
            <circle cx="60" cy="62" r="10" fill="#c9c5b5" opacity={0.45} />
            <circle cx="62" cy="32" r="4.5" fill="#c9c5b5" opacity={0.5} />
          </g>
        </svg>
      </div>
    </div>
  );
}

function Stars() {
  const stars = useMemo(
    () =>
      Array.from({ length: 46 }, (_, i) => {
        const r = rand(i * 7.13);
        return { x: rand(i * 3.7) * 100, y: rand(i * 5.1) * 62, s: 0.8 + r * 1.8, o: 0.35 + rand(i * 9.9) * 0.6, d: 2.5 + rand(i * 1.3) * 4, delay: -rand(i * 2.2) * 6 };
      }),
    [],
  );
  return (
    <div className="ws-layer" style={{ transform: "translateZ(-60px) scale(1.08)" }}>
      {stars.map((s, i) => (
        <span
          key={i}
          className="ws-star absolute rounded-full bg-white"
          style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.s, height: s.s, boxShadow: s.s > 2 ? "0 0 4px rgb(255 255 255 / 0.9)" : "none", ["--o" as string]: s.o, ["--d" as string]: `${s.d}s`, ["--delay" as string]: `${s.delay}s` }}
        />
      ))}
    </div>
  );
}

/** Deterministic 0..1 noise, so the sky doesn't reshuffle on every render. */
function rand(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function CloudBand({ count, depth, scale, top, pal, speed, opacity, seed }: { count: number; depth: number; scale: number; top: number; pal: Palette; speed: number; opacity: number; seed: number }) {
  if (!count) return null;
  return (
    <div className="ws-layer" style={{ transform: `translateZ(${depth}px)` }}>
      {Array.from({ length: count }, (_, i) => {
        const r = rand(seed * 31 + i * 7);
        const sp = speed * (0.85 + r * 0.4);
        return (
          <div
            key={i}
            className="ws-cloud"
            style={{
              top: `${top + rand(seed * 17 + i * 3) * 34}%`,
              left: 0,
              width: `${(34 + r * 18) * scale}%`,
              opacity,
              ["--speed" as string]: `${sp}s`,
              // Spread them out along their path from the start.
              ["--delay" as string]: `${-((i + rand(seed + i)) / count) * sp}s`,
            }}
          >
            <div className="ws-cloud-bob" style={{ ["--bob" as string]: `${7 + r * 6}s` }}>
              <Cloud pal={pal} variant={(seed + i) % 3} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

const CLOUD_SHAPES: [number, number, number][][] = [
  [
    [58, 70, 30],
    [92, 52, 40],
    [132, 60, 32],
    [160, 76, 22],
    [36, 82, 20],
  ],
  [
    [50, 74, 26],
    [80, 56, 32],
    [116, 48, 38],
    [150, 66, 28],
    [172, 82, 18],
  ],
  [
    [44, 78, 22],
    [74, 62, 30],
    [108, 58, 34],
    [140, 70, 26],
  ],
];

/** A soft, lit cloud: a pale top fading to a shaded belly, with a glow on its upper edge. */
function Cloud({ pal, variant }: { pal: Palette; variant: number }) {
  const id = useId();
  const circles = CLOUD_SHAPES[variant] ?? CLOUD_SHAPES[0]!;
  return (
    <svg viewBox="0 0 200 112" className="block w-full overflow-visible" style={{ filter: `drop-shadow(0 10px 14px ${pal.shade})` }}>
      <defs>
        <linearGradient id={`${id}f`} x1="0" y1="10" x2="0" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={pal.cloudTop} />
          <stop offset="62%" stopColor={pal.cloudTop} stopOpacity={0.96} />
          <stop offset="100%" stopColor={pal.cloudBottom} />
        </linearGradient>
        <radialGradient id={`${id}h`} cx="0.35" cy="0.2" r="0.7">
          <stop offset="0%" stopColor="#fff" stopOpacity={0.7} />
          <stop offset="100%" stopColor="#fff" stopOpacity={0} />
        </radialGradient>
      </defs>
      <g fill={`url(#${id}f)`}>
        {circles.map(([cx, cy, r], i) => (
          <circle key={i} cx={cx} cy={cy} r={r} />
        ))}
        <rect x={22} y={70} width={160} height={34} rx={17} />
      </g>
      <g fill={`url(#${id}h)`} opacity={0.6}>
        {circles.slice(1, 3).map(([cx, cy, r], i) => (
          <circle key={i} cx={cx - r * 0.15} cy={cy - r * 0.2} r={r * 0.8} />
        ))}
      </g>
    </svg>
  );
}

function Fog() {
  return (
    <div className="ws-layer" style={{ transform: "translateZ(30px)" }}>
      {[30, 52, 72].map((top, i) => (
        <div
          key={top}
          className="ws-fog absolute -left-[20%] h-[22%] w-[140%] rounded-full"
          style={{ top: `${top}%`, background: "linear-gradient(90deg, transparent, rgb(255 255 255 / 0.55), rgb(255 255 255 / 0.35), transparent)", filter: "blur(10px)", ["--speed" as string]: `${22 + i * 9}s`, animationDelay: `${-i * 5}s` }}
        />
      ))}
    </div>
  );
}

function Lightning() {
  const [strike, setStrike] = useState<{ id: number; path: string } | null>(null);
  useEffect(() => {
    let t = 0;
    const next = () => {
      t = window.setTimeout(
        () => {
          // A jagged bolt from the clouds, different each time.
          let x = 30 + Math.random() * 40;
          let y = 10;
          const pts = [`${x},${y}`];
          while (y < 82) {
            y += 8 + Math.random() * 10;
            x += (Math.random() - 0.5) * 14;
            pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
          }
          setStrike({ id: Date.now(), path: pts.join(" ") });
          next();
        },
        2600 + Math.random() * 5200,
      );
    };
    next();
    return () => window.clearTimeout(t);
  }, []);
  if (!strike) return null;
  return (
    <div className="ws-layer" style={{ transform: "translateZ(20px)" }} key={strike.id}>
      <motion.div className="absolute inset-0 bg-white" initial={{ opacity: 0 }} animate={{ opacity: [0, 0.75, 0.08, 0.45, 0] }} transition={{ duration: 0.55, times: [0, 0.12, 0.3, 0.42, 1] }} />
      <motion.svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 0.3, 1, 0] }} transition={{ duration: 0.5 }}>
        <polyline points={strike.path} fill="none" stroke="#fff" strokeWidth={0.9} strokeLinejoin="round" style={{ filter: "drop-shadow(0 0 2px #cfe0ff) drop-shadow(0 0 6px #9ec2ff)" }} vectorEffect="non-scaling-stroke" />
      </motion.svg>
    </div>
  );
}

interface Drop {
  x: number;
  y: number;
  z: number;
  len: number;
  speed: number;
  phase: number;
}

/** Rain streaks with splashes, or drifting snow; drawn only while on screen. */
function Precip({ kind, intensity, night }: { kind: "drizzle" | "rain" | "storm" | "snow"; intensity?: number; night: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0;
    let h = 0;
    let dpr = 1;
    let drops: Drop[] = [];
    let splashes: { x: number; y: number; t: number }[] = [];
    const base = { drizzle: 70, rain: 150, storm: 240, snow: 95 }[kind] * (intensity ?? 1);
    const wind = kind === "storm" ? 0.32 : kind === "snow" ? 0.12 : 0.16;
    const spawn = (anywhere: boolean): Drop => {
      const z = Math.random();
      const snow = kind === "snow";
      return {
        x: Math.random() * (w + h * wind) - h * wind,
        y: anywhere ? Math.random() * h : -20 - Math.random() * 40,
        z,
        len: snow ? (1 + z * 2.4) * dpr : (kind === "drizzle" ? 7 : 12 + z * 14) * dpr,
        speed: (snow ? 28 + z * 46 : kind === "drizzle" ? 520 + z * 260 : 820 + z * 520) * dpr,
        phase: Math.random() * Math.PI * 2,
      };
    };
    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      canvas.width = w;
      canvas.height = h;
      const n = Math.round(base * Math.min(2.2, (w * h) / (dpr * dpr) / (450 * 280)));
      drops = Array.from({ length: n }, () => spawn(true));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    let raf = 0;
    let last = performance.now();
    let visible = true;
    const io = new IntersectionObserver(([e]) => {
      visible = !!e?.isIntersecting;
      if (visible) loop(performance.now());
    });
    io.observe(canvas);

    const color = night ? "200 215 255" : "255 255 255";
    const draw = (dt: number) => {
      ctx.clearRect(0, 0, w, h);
      if (kind === "snow") {
        for (const d of drops) {
          d.y += d.speed * dt;
          d.phase += dt * (0.8 + d.z);
          d.x += (Math.sin(d.phase) * 18 + wind * 30) * dt * dpr;
          if (d.y > h + 6) Object.assign(d, spawn(false));
          ctx.beginPath();
          ctx.fillStyle = `rgb(${color} / ${0.45 + d.z * 0.5})`;
          ctx.arc(d.x, d.y, d.len, 0, Math.PI * 2);
          ctx.fill();
        }
        return;
      }
      ctx.lineCap = "round";
      for (const d of drops) {
        d.y += d.speed * dt;
        d.x += d.speed * wind * dt;
        if (d.y > h) {
          if (d.z > 0.55 && splashes.length < 60) splashes.push({ x: d.x, y: h - Math.random() * 6 * dpr, t: 0 });
          Object.assign(d, spawn(false));
          continue;
        }
        ctx.strokeStyle = `rgb(${color} / ${0.18 + d.z * 0.42})`;
        ctx.lineWidth = (0.6 + d.z * 0.9) * dpr;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x - d.len * wind, d.y - d.len);
        ctx.stroke();
      }
      // Tiny splashes where drops land.
      splashes = splashes.filter((s) => (s.t += dt) < 0.28);
      for (const s of splashes) {
        const k = s.t / 0.28;
        ctx.strokeStyle = `rgb(${color} / ${0.5 * (1 - k)})`;
        ctx.lineWidth = dpr;
        ctx.beginPath();
        ctx.ellipse(s.x, s.y, (2 + k * 6) * dpr, (0.8 + k * 1.6) * dpr, 0, Math.PI, 2 * Math.PI);
        ctx.stroke();
      }
    };
    const loop = (now: number) => {
      cancelAnimationFrame(raf);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      draw(reduced ? 0 : dt);
      if (visible && !reduced && document.visibilityState === "visible") raf = requestAnimationFrame(loop);
    };
    const onVis = () => {
      last = performance.now();
      if (document.visibilityState === "visible") loop(last);
    };
    document.addEventListener("visibilitychange", onVis);
    loop(last);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [kind, intensity, night]);
  return <canvas ref={ref} className="ws-layer h-full w-full" style={{ transform: "translateZ(14px)" }} />;
}
