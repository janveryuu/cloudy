/**
 * Control Center pieces shared by the dock popovers and the island: a thick
 * slider, a ring gauge, a sparkline, a toggle tile and signal bars.
 *
 * Colours come from --ui-* variables the host surface sets (see
 * `dockUiVars` / `islandUiVars`), so the same parts fit both looks.
 */
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { animate, motion, useMotionValue, useSpring, useTransform } from "motion/react";
import { ChevronRight, Loader2 } from "lucide-react";

export const dockUiVars = {
  "--ui-text": "var(--d-popover-text)",
  "--ui-muted": "var(--d-muted)",
  "--ui-well": "var(--d-well)",
  "--ui-hover": "var(--d-hover)",
  "--ui-accent": "var(--d-accent)",
  "--ui-on-accent": "var(--d-on-accent)",
  "--ui-divider": "var(--d-divider)",
  "--ui-fill": "var(--d-popover-text)",
  "--ui-on-fill": "var(--d-popover-solid, var(--d-popover))",
} as CSSProperties;

export const islandUiVars = {
  "--ui-text": "var(--island-text)",
  "--ui-muted": "var(--island-muted)",
  "--ui-well": "color-mix(in srgb, var(--island-text) 8%, transparent)",
  "--ui-hover": "color-mix(in srgb, var(--island-text) 14%, transparent)",
  "--ui-accent": "var(--island-accent)",
  "--ui-on-accent": "#fff",
  "--ui-divider": "color-mix(in srgb, var(--island-text) 12%, transparent)",
  "--ui-fill": "var(--island-text)",
  "--ui-on-fill": "var(--island-solid)",
} as CSSProperties;

/**
 * Sends only the newest value and never two at once, so a slow device
 * (screen brightness over WMI/DDC) can't apply an old value last.
 */
export function useLatest(send: (v: number) => Promise<unknown>) {
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });
  const q = useRef<{ busy: boolean; next: number | null }>({ busy: false, next: null });
  return useCallback((v: number) => {
    const st = q.current;
    if (st.busy) {
      st.next = v;
      return;
    }
    const run = (x: number) => {
      st.busy = true;
      void sendRef.current(x)
        .catch(() => undefined)
        .finally(() => {
          st.busy = false;
          const n = st.next;
          st.next = null;
          if (n !== null) run(n);
        });
    };
    run(v);
  }, []);
}

const clamp = (v: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, v));

/**
 * Thick Control Center slider (0–100). Drag anywhere on it (relative, like
 * macOS, so grabbing never jumps), click to set, wheel or arrow keys to nudge.
 * The fill rides a spring; it bumps softly at either end.
 */
export function PillSlider({
  label,
  value,
  onChange,
  onCommit,
  icon,
  off = false,
  disabled = false,
  height = 30,
  valueText,
}: {
  label: string;
  value: number | null;
  /** Live value while dragging (send it with useLatest). */
  onChange: (v: number) => void;
  onCommit?: (v: number) => void;
  /** Drawn inside the track's left end; turns to the fill's ink as it's covered. */
  icon?: ReactNode;
  /** Muted: the fill greys out but keeps its length. */
  off?: boolean;
  disabled?: boolean;
  height?: number;
  valueText?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<number | null>(null);
  const shown = clamp(live ?? value ?? 0);
  const fill = useSpring(shown, { stiffness: 700, damping: 48, mass: 0.6 });
  const width = useTransform(fill, (v) => `${Math.max(v, 0)}%`);
  const bump = useMotionValue(1);
  const drag = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const wheelAt = useRef(0);

  useEffect(() => {
    fill.set(shown);
  }, [shown, fill]);

  const edgeBump = (v: number) => {
    if (v <= 0 || v >= 100) void animate(bump, [1, v <= 0 ? 0.97 : 1.03, 1], { duration: 0.28, ease: [0.22, 1, 0.36, 1] });
  };

  const set = (v: number, final: boolean) => {
    const n = Math.round(clamp(v));
    setLive(final ? null : n);
    if (n !== shown) onChange(n);
    if (final) onCommit?.(n);
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, v: shown, moved: false };
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = track.current;
    if (!d || !el) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 3) return;
    d.moved = true;
    const next = clamp(d.v + (dx / el.clientWidth) * 100);
    if ((next <= 0 || next >= 100) && next !== live) edgeBump(next);
    set(next, false);
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    const el = track.current;
    if (!d || !el) return;
    if (!d.moved) {
      // A click sets the value where it landed.
      const r = el.getBoundingClientRect();
      set(((e.clientX - r.left) / r.width) * 100, true);
    } else {
      set(live ?? shown, true);
    }
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 2;
    const k = e.key;
    if (k === "ArrowRight" || k === "ArrowUp") set(shown + step, true);
    else if (k === "ArrowLeft" || k === "ArrowDown") set(shown - step, true);
    else if (k === "Home") set(0, true);
    else if (k === "End") set(100, true);
    else return;
    e.preventDefault();
  };

  return (
    <motion.div
      ref={track}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={shown}
      aria-valuetext={valueText ?? `${shown}%`}
      aria-disabled={disabled || undefined}
      data-no-drag
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => (drag.current = null)}
      onKeyDown={onKey}
      onWheel={(e) => {
        e.stopPropagation();
        if (disabled) return;
        const now = performance.now();
        if (now - wheelAt.current < 30) return;
        wheelAt.current = now;
        const next = clamp(shown + (e.deltaY < 0 ? 2 : -2));
        edgeBump(next);
        set(next, true);
      }}
      className="ui-slider relative w-full touch-none overflow-hidden outline-none focus-visible:shadow-[0_0_0_2px_var(--ui-accent)]"
      style={{ height, borderRadius: height / 2, scaleY: bump, opacity: disabled ? 0.45 : 1 }}
    >
      <motion.span
        aria-hidden
        className="absolute inset-y-0 left-0"
        style={{ width, borderRadius: height / 2, background: off ? "color-mix(in srgb, var(--ui-fill) 38%, transparent)" : "var(--ui-fill)" }}
      />
      {icon && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 grid place-items-center transition-colors duration-150"
          // The icon sits at the left end: once the fill covers it, it takes the fill's ink.
          style={{ width: height, color: shown > 9 && !off ? "var(--ui-on-fill, #111)" : "var(--ui-muted)" }}
        >
          {icon}
        </span>
      )}
    </motion.div>
  );
}

/** Ring gauge: the arc sweeps to the value on a spring; centre shows the number. */
export function Gauge({
  value,
  color,
  size = 72,
  stroke = 7,
  children,
  label,
  selected,
  onClick,
}: {
  value: number | null;
  color: string;
  size?: number;
  stroke?: number;
  children?: ReactNode;
  label: string;
  selected?: boolean;
  onClick?: () => void;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  // 270° arc, open at the bottom.
  const arc = c * 0.75;
  const v = useSpring(clamp(value ?? 0), { stiffness: 120, damping: 20 });
  useEffect(() => {
    v.set(clamp(value ?? 0));
  }, [value, v]);
  const dash = useTransform(v, (x) => `${(x / 100) * arc} ${c}`);
  const id = useId();
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      aria-label={label}
      aria-pressed={onClick ? !!selected : undefined}
      className="ui-gauge relative grid place-items-center rounded-[18px] outline-none transition-[background-color,transform] duration-150 active:scale-[0.97]"
      style={{ width: size + 14, height: size + 10, background: selected ? "var(--ui-well)" : "transparent" }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden style={{ transform: "rotate(135deg)" }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.75} />
            <stop offset="100%" stopColor={color} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--ui-well)" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${arc} ${c}`} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#${id})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          style={{ strokeDasharray: dash, filter: `drop-shadow(0 0 4px ${color}66)` }}
        />
      </svg>
      <span className="absolute inset-0 grid place-items-center">{children}</span>
    </Tag>
  );
}

/** Area sparkline of the last minute (0–100), newest on the right. */
export function Sparkline({ data, color, height = 40, max = 100 }: { data: number[]; color: string; height?: number; max?: number }) {
  const id = useId();
  const w = 100;
  const pts = data.length > 1 ? data : [0, 0];
  const step = w / (pts.length - 1);
  const y = (v: number) => height - 2 - (Math.min(max, Math.max(0, v)) / max) * (height - 4);
  const line = pts.map((v, i) => `${i ? "L" : "M"}${(i * step).toFixed(2)},${y(v).toFixed(2)}`).join("");
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.32} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={`${line}L${w},${height}L0,${height}Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth={1.6} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** Wi-Fi strength: four rising bars, the lit ones in ink. */
export function SignalBars({ level, size = 14 }: { level: number; size?: number }) {
  return (
    <span className="inline-flex items-end gap-[1.5px]" style={{ height: size }} aria-hidden>
      {[1, 2, 3, 4].map((b) => (
        <span key={b} className="w-[3px] rounded-[1px]" style={{ height: `${25 * b}%`, background: "currentColor", opacity: b <= level ? 1 : 0.22 }} />
      ))}
    </span>
  );
}

/**
 * Control Center toggle tile: round icon (accent when on), title and a status
 * line; the chevron side opens details.
 */
export function Tile({
  icon,
  title,
  status,
  on,
  busy,
  disabled,
  onToggle,
  onMore,
  moreLabel,
  wide,
}: {
  icon: ReactNode;
  title: string;
  status?: string;
  on: boolean;
  busy?: boolean;
  disabled?: boolean;
  onToggle?: () => void;
  onMore?: () => void;
  moreLabel?: string;
  wide?: boolean;
}) {
  return (
    <div className={`ui-tile flex min-w-0 items-center gap-2 rounded-[16px] p-1.5 pe-1 ${wide ? "col-span-2" : ""}`} style={{ background: "var(--ui-well)" }}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={title}
        aria-busy={busy || undefined}
        disabled={disabled || !onToggle}
        onClick={onToggle}
        data-no-drag
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full outline-none transition-[background-color,color,transform] duration-200 active:scale-90 disabled:opacity-40 focus-visible:shadow-[0_0_0_2px_var(--ui-accent)]"
        style={on ? { background: "var(--ui-accent)", color: "var(--ui-on-accent)" } : { background: "var(--ui-hover)", color: "var(--ui-text)" }}
      >
        {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : icon}
      </button>
      <button
        type="button"
        onClick={onMore ?? onToggle}
        disabled={disabled}
        aria-label={moreLabel ?? title}
        data-no-drag
        className="flex min-w-0 flex-1 items-center gap-1 rounded-[10px] py-0.5 text-start outline-none disabled:opacity-50 focus-visible:shadow-[0_0_0_2px_var(--ui-accent)]"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12px] font-semibold leading-[15px]">{title}</span>
          {status && (
            <span className="block truncate text-[10.5px] leading-[13px]" style={{ color: "var(--ui-muted)" }}>
              {status}
            </span>
          )}
        </span>
        {onMore && <ChevronRight size={13} className="shrink-0" style={{ color: "var(--ui-muted)" }} aria-hidden />}
      </button>
    </div>
  );
}

/** A number that tweens to its new value (for live stats). */
export function TweenNumber({ value, suffix = "", decimals = 0 }: { value: number | null | undefined; suffix?: string; decimals?: number }) {
  const mv = useSpring(value ?? 0, { stiffness: 160, damping: 26 });
  const [text, setText] = useState(() => (value === null || value === undefined ? "—" : value.toFixed(decimals)));
  useEffect(() => {
    if (value === null || value === undefined) return;
    mv.set(value);
  }, [value, mv]);
  useEffect(() => mv.on("change", (v) => setText(v.toFixed(decimals))), [mv, decimals]);
  return (
    <span className="tabular-nums">
      {value === null || value === undefined ? "—" : text}
      {value === null || value === undefined ? "" : suffix}
    </span>
  );
}
