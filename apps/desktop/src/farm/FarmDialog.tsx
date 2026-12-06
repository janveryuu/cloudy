import { useEffect, useId, useRef, type ReactNode } from "react";
import { motion, useIsPresent } from "motion/react";
import { X } from "lucide-react";

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A farm sheet: modal, focus stays inside, Escape or the scrim closes it, and
 * focus returns to whatever opened it.
 */
export function FarmDialog({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  const opener = useRef<HTMLElement | null>(null);
  const present = useIsPresent();
  useEffect(() => {
    close.current = onClose;
  });
  // Hand focus back as soon as the sheet starts closing, not after its exit animation.
  const live = useRef(true);
  useEffect(() => {
    live.current = present;
    if (!present && opener.current?.isConnected) opener.current.focus();
  }, [present]);

  useEffect(() => {
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    opener.current = from;
    const el = panel.current;
    // First real choice gets focus; the close button only if there is none.
    const items = el ? [...el.querySelectorAll<HTMLElement>(FOCUSABLE)] : [];
    (items.find((i) => !i.dataset.close) ?? items[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (!live.current || !el?.isConnected) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== "Tab" || !el) return;
      const list = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (list.length === 0) return;
      const first = list[0]!;
      const last = list[list.length - 1]!;
      if (e.shiftKey && (document.activeElement === first || !el.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !el.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (from?.isConnected && !from.contains(document.activeElement) && document.activeElement === document.body) from.focus();
    };
  }, []);

  return (
    <motion.div
      className="farm-scrim absolute inset-0 z-50 flex items-end justify-center p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
    >
      <motion.div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="farm-sheet w-full max-w-[580px] rounded-[22px] p-4"
        initial={{ y: 36, opacity: 0.6 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 28, opacity: 0 }}
        transition={{ type: "spring", stiffness: 420, damping: 34 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-[1.02rem] font-extrabold">
              {title}
            </h2>
            {subtitle && <p className="farm-muted mt-0.5 text-[0.8rem]">{subtitle}</p>}
          </div>
          <button type="button" data-close="1" onClick={onClose} aria-label="Close" className="farm-icon-btn grid h-9 w-9 shrink-0 place-items-center rounded-full">
            <X size={16} aria-hidden />
          </button>
        </div>
        <div className="max-h-[min(60vh,420px)] overflow-y-auto pr-0.5">{children}</div>
      </motion.div>
    </motion.div>
  );
}
