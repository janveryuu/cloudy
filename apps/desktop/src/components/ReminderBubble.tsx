import { forwardRef } from "react";
import { Check, Droplet, Eye, PersonStanding, StretchHorizontal, X } from "lucide-react";

export type ReminderKind = "water" | "stretch" | "eyes" | "posture";

const COPY: Record<ReminderKind, { text: string; icon: typeof Droplet; color: string }> = {
  water: { text: "Time for a refill", icon: Droplet, color: "#2f7de1" },
  stretch: { text: "Stretch break?", icon: StretchHorizontal, color: "#8a5cff" },
  eyes: { text: "Rest your eyes 20s", icon: Eye, color: "#0f8f8a" },
  posture: { text: "Sit up tall?", icon: PersonStanding, color: "#d9622b" },
};

/** Speech bubble with done / later buttons, pointing at the pet. */
export const ReminderBubble = forwardRef<HTMLDivElement, { kind: ReminderKind; onDone: () => void; onSnooze: () => void }>(
  function ReminderBubble({ kind, onDone, onSnooze }, ref) {
    const c = COPY[kind];
    const Icon = c.icon;
    return (
      <div
        ref={ref}
        role="alertdialog"
        aria-label={c.text}
        className="relative flex items-center gap-2 rounded-full border-2 border-[#3a2a1c] bg-surface py-1.5 pl-3 pr-1.5 text-ink shadow-[var(--shadow)]"
      >
        <Icon size={16} style={{ color: c.color }} aria-hidden />
        <span className="whitespace-nowrap text-[0.86rem] font-bold">{c.text}</span>
        <button
          type="button"
          onClick={onDone}
          aria-label="Done"
          className="grid h-7 w-7 place-items-center rounded-full bg-[#3a2a1c] text-white transition-transform duration-150 active:scale-90"
        >
          <Check size={15} strokeWidth={3} aria-hidden />
        </button>
        <button
          type="button"
          onClick={onSnooze}
          aria-label="Remind me in 10 minutes"
          title="Remind me in 10 minutes"
          className="grid h-7 w-7 place-items-center rounded-full text-muted transition-[background-color,transform] duration-150 hover:bg-surface-2 active:scale-90"
        >
          <X size={15} strokeWidth={3} aria-hidden />
        </button>
        <span
          aria-hidden
          className="absolute -right-[7px] bottom-3 h-3 w-3 rotate-45 border-r-2 border-t-2 border-[#3a2a1c] bg-surface"
        />
      </div>
    );
  },
);
