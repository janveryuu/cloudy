import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { PetSides } from "../components/PetSides";
import type { ReminderKind } from "../components/ReminderBubble";
import { useAgentSnapshot } from "../lib/agents";
import { useTheme } from "../lib/theme";

interface CardsState {
  cards: boolean;
  reminder: ReminderKind | null;
}
const NONE: CardsState = { cards: false, reminder: null };

/**
 * Cards and reminders for the pet the desktop core draws itself. This window
 * lies exactly over the pet's, opens when there is something to show, and is
 * let go a while after it closes.
 */
export function PetCards() {
  useTheme();
  const snapshot = useAgentSnapshot();
  const [state, setState] = useState<CardsState>(NONE);
  const usageRef = useRef<HTMLDivElement>(null);
  const sessionsRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const open = state.cards || state.reminder !== null;

  useEffect(() => {
    const un = listen<CardsState | null>("petcards://state", ({ payload }) => setState(payload ?? NONE));
    void un.then(() => invoke<CardsState | null>("pet_cards_state")).then((s) => setState(s ?? NONE)).catch(() => undefined);
    return () => {
      void un.then((f) => f());
    };
  }, []);

  // Everything but the cards lets clicks through.
  const settled = useCallback(() => {
    const hitboxes = [usageRef, sessionsRef, bubbleRef].flatMap((ref) => {
      const r = ref.current?.getBoundingClientRect();
      return r ? [{ x: r.left, y: r.top, width: r.width, height: r.height }] : [];
    });
    void invoke("set_hitboxes", { hitboxes }).catch(() => undefined);
    if (hitboxes.length === 0) void invoke("pet_cards_closed").catch(() => undefined);
  }, []);
  useEffect(() => {
    settled();
    if (!open) return;
    // Self-heal: a missed update must never leave a card unclickable.
    const id = window.setInterval(settled, 1500);
    return () => window.clearInterval(id);
  }, [open, settled]);

  const answer = (action: "done" | "snooze") => {
    const kind = state.reminder;
    if (!kind) return;
    setState(NONE);
    void invoke("reminder_respond", { kind, action }).catch(() => undefined);
    // The pet acts it out.
    void emit("petcards://answer", { kind, action }).catch(() => undefined);
  };

  return (
    <PetSides snapshot={snapshot} cardsOpen={state.cards} reminder={state.reminder} onAnswer={answer} onSettled={settled} usageRef={usageRef} sessionsRef={sessionsRef} bubbleRef={bubbleRef}>
      <div className="w-[220px] shrink-0" />
    </PetSides>
  );
}
