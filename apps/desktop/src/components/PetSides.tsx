import type { ReactNode, Ref } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { AgentSnapshot } from "../lib/agents";
import { SessionsCard, UsageCard } from "./AgentCards";
import { ReminderBubble, type ReminderKind } from "./ReminderBubble";

interface PetSidesProps {
  snapshot: AgentSnapshot;
  cardsOpen: boolean;
  reminder: ReminderKind | null;
  onAnswer: (action: "done" | "snooze") => void;
  /** A card finished moving in or out. */
  onSettled: () => void;
  usageRef: Ref<HTMLDivElement>;
  sessionsRef: Ref<HTMLDivElement>;
  bubbleRef: Ref<HTMLDivElement>;
  /** What stands on the left while no card is open. */
  companions?: ReactNode;
  /** The pet, or the room it stands in. */
  children: ReactNode;
}

/** The pet's window: cards and reminders either side of the pet in the middle. */
export function PetSides({ snapshot, cardsOpen, reminder, onAnswer, onSettled, usageRef, sessionsRef, bubbleRef, companions, children }: PetSidesProps) {
  const card = (side: "left" | "right") => ({
    initial: { opacity: 0, scale: 0.94, x: side === "left" ? 14 : -14 },
    animate: { opacity: 1, scale: 1, x: 0 },
    exit: { opacity: 0, scale: 0.96, x: side === "left" ? 8 : -8 },
    transition: { type: "spring" as const, stiffness: 520, damping: 34, mass: 0.7 },
    style: { transformOrigin: side === "left" ? "right center" : "left center" },
    onAnimationComplete: onSettled,
  });

  return (
    <div className="flex h-full w-full items-end justify-center gap-1 pb-1">
      <div className="flex h-full w-[200px] items-end justify-end pb-6">
        <AnimatePresence mode="popLayout" onExitComplete={onSettled}>
          {reminder ? (
            <motion.div key="reminder" {...card("left")}>
              <ReminderBubble ref={bubbleRef} kind={reminder} onDone={() => onAnswer("done")} onSnooze={() => onAnswer("snooze")} />
            </motion.div>
          ) : cardsOpen ? (
            <motion.div key="usage" {...card("left")}>
              <UsageCard ref={usageRef} usage={snapshot.usage} />
            </motion.div>
          ) : (
            companions && (
              <motion.div
                key="companions"
                className="flex items-end gap-1"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                transition={{ type: "spring", stiffness: 420, damping: 30 }}
              >
                {companions}
              </motion.div>
            )
          )}
        </AnimatePresence>
      </div>
      {children}
      <div className="flex h-full w-[200px] items-end justify-start pb-6">
        <AnimatePresence onExitComplete={onSettled}>
          {cardsOpen && (
            <motion.div key="sessions" {...card("right")}>
              <SessionsCard ref={sessionsRef} sessions={snapshot.sessions} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
