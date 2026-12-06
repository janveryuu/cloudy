import { Check } from "lucide-react";
import { AUTO_THEME, THEMES, themeMeta, useAutoPair, type ThemeChoice, type ThemeId } from "../lib/theme";

/** Small gradient tile with the theme's icon, painted with the theme's own tokens. */
export function ThemeBadge({ id, size = 26 }: { id: ThemeChoice; size?: number }) {
  const radius = Math.round(size * 0.32);
  const iconSize = Math.round(size * 0.56);
  if (id === "auto") {
    const Icon = AUTO_THEME.icon;
    return (
      <span
        className="theme-badge"
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          background: "linear-gradient(135deg, #ffe9c2 0%, #f6b98a 49%, #3a3266 51%, #1d1a3a 100%)",
          color: "#ffffff",
        }}
        aria-hidden
      >
        <Icon size={iconSize} strokeWidth={2.2} style={{ filter: "drop-shadow(0 1px 1px rgb(0 0 0 / 0.35))" }} />
      </span>
    );
  }
  const Icon = themeMeta(id).icon;
  return (
    <span data-theme={id} className="theme-badge" style={{ width: size, height: size, borderRadius: radius }} aria-hidden>
      <Icon size={iconSize} strokeWidth={2.2} />
    </span>
  );
}

/** A tiny pet menu drawn with the theme's real tokens. */
export function ThemePreview({ id, height = 64 }: { id: ThemeId; height?: number }) {
  return (
    <span data-theme={id} className="relative block w-full overflow-hidden bg-bg" style={{ height }} aria-hidden>
      <span className="theme-panel absolute inset-x-2.5 bottom-[-6px] top-2 flex flex-col gap-[5px] rounded-[9px] px-2 pt-2">
        <span className="flex items-center gap-1.5">
          <span className="h-3.5 w-3.5 shrink-0 rounded-[4px] bg-accent-soft" />
          <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
            <span className="block h-[4px] w-[55%] rounded-full bg-ink opacity-85" />
            <span className="block h-[3px] w-[35%] rounded-full bg-muted opacity-70" />
          </span>
        </span>
        <span className="block h-[4px] overflow-hidden rounded-full bg-surface-2">
          <span className="bg-accent-grad block h-full w-[62%] rounded-full" />
        </span>
        <span className="block h-[9px] rounded-[3px] bg-surface-2" />
        <span className="block h-[9px] rounded-[3px] bg-surface-2" />
      </span>
    </span>
  );
}

function AutoPreview({ height }: { height: number }) {
  const [pair] = useAutoPair();
  return (
    <span className="relative block w-full overflow-hidden" style={{ height }} aria-hidden>
      <span className="absolute inset-0" style={{ clipPath: "polygon(0 0, 62% 0, 38% 100%, 0 100%)" }}>
        <ThemePreview id={pair.light} height={height} />
      </span>
      <span className="absolute inset-0" style={{ clipPath: "polygon(62% 0, 100% 0, 100% 100%, 38% 100%)" }}>
        <ThemePreview id={pair.dark} height={height} />
      </span>
    </span>
  );
}

const CHOICES: ThemeChoice[] = ["auto", ...THEMES.map((t) => t.id)];

function labelOf(id: ThemeChoice) {
  return id === "auto" ? AUTO_THEME.label : themeMeta(id).label;
}
function blurbOf(id: ThemeChoice) {
  return id === "auto" ? AUTO_THEME.blurb : themeMeta(id).blurb;
}

/**
 * Theme cards with a live preview, badge and name. Used by the pet menu
 * (2 columns), Cloudy Home and the Pet Lab.
 */
export function ThemeGrid({
  value,
  onChange,
  columns,
  compact = false,
  previewHeight = 64,
  cardClassName = "",
  label = "Menu theme",
}: {
  value: ThemeChoice;
  onChange: (t: ThemeChoice) => void;
  columns: 2 | 3 | 4;
  compact?: boolean;
  previewHeight?: number;
  cardClassName?: string;
  label?: string;
}) {
  const cols = columns === 2 ? "grid-cols-2" : columns === 3 ? "grid-cols-3" : "grid-cols-4";
  return (
    <div role="radiogroup" aria-label={label} className={`grid ${cols} gap-2`}>
      {CHOICES.map((id) => {
        const on = id === value;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={on}
            aria-description={blurbOf(id)}
            onClick={() => onChange(id)}
            className={`group flex flex-col overflow-hidden rounded-[14px] border text-left transition-[transform,border-color,box-shadow] duration-200 active:scale-[0.97] ${
              on ? "border-accent ring-2 ring-accent/35" : "border-line hover:border-muted/50"
            } ${cardClassName}`}
          >
            <span className="relative block overflow-hidden rounded-t-[13px]">
              {id === "auto" ? <AutoPreview height={previewHeight} /> : <ThemePreview id={id} height={previewHeight} />}
              {on && (
                <span className="bg-accent-grad absolute right-1.5 top-1.5 grid h-[18px] w-[18px] place-items-center rounded-full text-on-accent">
                  <Check size={11} strokeWidth={3.2} aria-hidden />
                </span>
              )}
            </span>
            <span className={`flex items-center ${compact ? "gap-1.5 px-1.5 py-1.5" : "gap-2 px-2.5 py-2"}`}>
              <ThemeBadge id={id} size={compact ? 18 : 24} />
              <span className="min-w-0 flex-1">
                <span className={`block truncate font-bold leading-tight ${compact ? "text-[0.72rem] tracking-[-0.01em]" : "text-[0.82rem]"}`}>{labelOf(id)}</span>
                {!compact && <span className="block truncate text-[0.7rem] leading-tight text-muted">{blurbOf(id)}</span>}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Pick the light and dark themes that Auto switches between. */
export function AutoPairPicker() {
  const [pair, setSlot] = useAutoPair();
  return (
    <div className="flex flex-col gap-3">
      {(["light", "dark"] as const).map((slot) => (
        <div key={slot}>
          <p className="mb-1.5 text-[0.76rem] font-bold text-muted">{slot === "light" ? "When Windows is light" : "When Windows is dark"}</p>
          <div role="radiogroup" aria-label={slot === "light" ? "Auto theme for light mode" : "Auto theme for dark mode"} className="flex flex-wrap gap-1.5">
            {THEMES.filter((t) => t.mode === slot).map((t) => {
              const on = pair[slot] === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setSlot(slot, t.id)}
                  className={`flex h-9 items-center gap-2 rounded-full border pl-1 pr-3 text-[0.78rem] font-bold transition-[transform,border-color] active:scale-[0.97] ${
                    on ? "border-accent ring-2 ring-accent/30" : "border-line hover:border-muted/50"
                  }`}
                >
                  <ThemeBadge id={t.id} size={26} />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
