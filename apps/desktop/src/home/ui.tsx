import type { ReactNode } from "react";
import { Switch } from "../components/AgentsView";

/** Page title block at the top of every Home section. */
export function PageHeader({ eyebrow, title, body, action }: { eyebrow?: string; title: string; body?: string; action?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 max-w-[62ch]">
        {eyebrow && <p className="mb-1 text-[0.74rem] font-bold uppercase tracking-[0.14em] text-accent">{eyebrow}</p>}
        <h1 className="text-[1.9rem] font-black leading-[1.1] tracking-[-0.025em] text-balance">{title}</h1>
        {body && <p className="mt-2 text-[0.95rem] leading-relaxed text-muted text-pretty">{body}</p>}
      </div>
      {action}
    </header>
  );
}

export function Card({ children, className = "", as: As = "section", labelledBy }: { children: ReactNode; className?: string; as?: "section" | "div" | "li"; labelledBy?: string }) {
  return (
    <As className={`glass-card p-5 ${className}`} aria-labelledby={labelledBy}>
      {children}
    </As>
  );
}

export function CardTitle({ id, children, hint }: { id?: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 id={id} className="text-[1.02rem] font-extrabold tracking-[-0.01em]">
        {children}
      </h2>
      {hint}
    </div>
  );
}

/** A labelled on/off row. */
export function ToggleRow({ icon, title, body, on, onChange, disabled }: { icon?: ReactNode; title: string; body?: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-3.5 py-3">
      {icon && (
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-accent-soft text-accent" aria-hidden>
          {icon}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-[0.93rem] font-bold">{title}</p>
        {body && <p className="mt-0.5 text-[0.8rem] leading-snug text-muted">{body}</p>}
      </div>
      <Switch on={on} label={title} onChange={onChange} disabled={disabled} />
    </div>
  );
}

/** Pill-style single choice. */
export function Segmented<T extends string>({ value, options, onChange, label, size = "md" }: { value: T; options: { id: T; label: string; icon?: ReactNode; hint?: string }[]; onChange: (v: T) => void; label: string; size?: "sm" | "md" }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex gap-1 rounded-[14px] bg-surface-2 p-1">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={o.label ? undefined : o.hint}
            title={o.hint}
            onClick={() => onChange(o.id)}
            className={`flex items-center justify-center gap-1.5 rounded-[10px] font-bold transition-[background-color,color,box-shadow,transform] duration-150 active:scale-[0.97] ${
              size === "sm" ? "h-8 px-2.5 text-[0.76rem]" : "h-9 px-3.5 text-[0.84rem]"
            } ${on ? "nav-active text-ink" : "text-muted hover:text-ink"}`}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`home-skeleton rounded-[14px] ${className}`} aria-hidden />;
}

/** Progress bar with an accent gradient fill. */
export function Bar({ pct, label, thin }: { pct: number; label: string; thin?: boolean }) {
  const v = Math.max(0, Math.min(100, pct));
  return (
    <div className={`${thin ? "h-1.5" : "h-2.5"} overflow-hidden rounded-full bg-surface-2`} role="progressbar" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${v}%`, background: "var(--accent-grad)" }} />
    </div>
  );
}
