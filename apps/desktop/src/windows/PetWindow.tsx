import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { availableMonitors, getCurrentWindow, PhysicalPosition } from "@tauri-apps/api/window";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { LivePet, anchorsOf, lookFor, usePetController, type PetKind } from "@cloudy/pet-rig";
import { SessionsCard, UsageCard } from "../components/AgentCards";
import { ReminderBubble, type ReminderKind } from "../components/ReminderBubble";
import { focusFor, useAgentSnapshot, type PetFocus } from "../lib/agents";
import { useShop } from "../lib/shop";
import { PET_AGENT, useSettings, petName } from "../lib/settings";
import { play, type Sfx } from "../lib/sfx";
import { useTheme } from "../lib/theme";

const PET_SIZE = 220;
/** Pet body bounds in viewBox units (viewBox is -26 -30 52 46). */
/** Grab area around the pet's sprite, in pet units (with room for its float and bounce). */
function bodyOf(kind: PetKind, classic: string) {
  const b = anchorsOf(lookFor(kind, classic)).box;
  return { x0: b.x - 1, x1: b.x + b.w + 1, y0: b.y - 3, y1: b.y + b.h + 1 };
}
const VB = { x: -26, y: -30, w: 52, h: 46 };
const DRAG_THRESHOLD = 4;
const HOVER_OPEN_MS = 260;
const HOVER_CLOSE_MS = 420;

const POS_KEY = "cloudy.pet.position.v2";

interface ActivityPayload {
  keys: number;
  scroll: number;
}

interface CursorPayload {
  x: number;
  y: number;
  inside: boolean;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Transparent always-on-top window that hosts the pet on the desktop. */
export function PetWindow() {
  useTheme();
  const snapshot = useAgentSnapshot();
  const shop = useShop();
  const [settings] = useSettings();
  const mainKind = settings["pet.main"];
  const classic = settings["pet.classic"];
  const mainAgent = PET_AGENT[mainKind];
  const busy = (f: PetFocus) => f.status !== "idle" || f.workingCount > 0;
  const geminiFocus = [focusFor(snapshot, "gemini"), focusFor(snapshot, "antigravity")].find(busy) ?? focusFor(snapshot, "gemini");
  const byKind: Record<"cloudy" | "puff" | "nova", PetFocus> = {
    cloudy: focusFor(snapshot, "claude"),
    puff: focusFor(snapshot, "codex"),
    nova: geminiFocus,
  };
  // Mochi follows whichever agent most needs attention.
  const rank = (f: PetFocus) => ({ "needs-you": 6, error: 5, done: 4 } as Record<string, number>)[f.status] ?? (f.workingCount > 0 ? 3 : 1);
  const focus = mainAgent === null ? Object.values(byKind).sort((a, b) => rank(b) - rank(a))[0]! : byKind[mainKind as "cloudy" | "puff" | "nova"];
  // Other agents get their own small pets while they have something going on.
  const companions: { kind: PetKind; focus: PetFocus }[] = (["cloudy", "puff", "nova"] as const)
    .filter((k) => k !== mainKind && mainAgent !== null && busy(byKind[k]))
    .map((k) => ({ kind: k, focus: byKind[k] }));
  const engine = usePetController({ agentStatus: focus.status, effort: focus.effort });
  const soundOn = settings["sounds.enabled"] === "1";
  const sfx = useCallback((s: Sfx) => soundOn && play(s), [soundOn]);

  // Chime when the agent finishes, soft bell when it needs you.
  const lastStatus = useRef(focus.status);
  useEffect(() => {
    if (focus.status !== lastStatus.current) {
      if (focus.status === "done") sfx("done");
      if (focus.status === "needs-you") sfx("bell");
      lastStatus.current = focus.status;
    }
  }, [focus.status, sfx]);

  useEffect(() => {
    const up = listen<number>("game://levelup", () => {
      sfx("levelup");
      engine.perform("cheer");
    });
    return () => {
      void up.then((f) => f());
    };
  }, [engine, sfx]);
  const svgWrap = useRef<HTMLDivElement>(null);
  const usageRef = useRef<HTMLDivElement>(null);
  const sessionsRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [reminder, setReminder] = useState<ReminderKind | null>(null);
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  const [cardsOpen, setCardsOpen] = useState(false);

  const bodyRect = useCallback((): Rect | null => {
    const el = svgWrap.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const sx = r.width / VB.w;
    const sy = r.height / VB.h;
    const BODY = bodyOf(mainKind, classic);
    return {
      x: r.left + (BODY.x0 - VB.x) * sx,
      y: r.top + (BODY.y0 - VB.y) * sy,
      width: (BODY.x1 - BODY.x0) * sx,
      height: (BODY.y1 - BODY.y0) * sy,
    };
  }, [mainKind, classic]);

  // Report interactive regions so the core can make everything else click-through.
  const sendHitboxes = useCallback(() => {
    const boxes: Rect[] = [];
    const body = bodyRect();
    if (body) boxes.push(body);
    for (const ref of [usageRef, sessionsRef, bubbleRef]) {
      const el = ref.current;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      boxes.push({ x: r.left, y: r.top, width: r.width, height: r.height });
    }
    void invoke("set_hitboxes", { hitboxes: boxes }).catch(() => undefined);
  }, [bodyRect]);

  useEffect(() => {
    sendHitboxes();
    window.addEventListener("resize", sendHitboxes);
    // Self-heal: re-send now and then, so a missed update can never leave
    // the pet unclickable (or a closed card still catching clicks).
    const id = window.setInterval(sendHitboxes, 1500);
    return () => {
      window.removeEventListener("resize", sendHitboxes);
      window.clearInterval(id);
    };
  }, [sendHitboxes, cardsOpen, reminder]);

  // Wellbeing reminders: show a bubble; the pet acts it out when you answer.
  useEffect(() => {
    const due = listen<ReminderKind>("reminder://due", ({ payload }) => {
      setCardsOpen(false);
      setReminder(payload);
    });
    const expired = listen<ReminderKind>("reminder://expired", () => setReminder(null));
    return () => {
      void due.then((f) => f());
      void expired.then((f) => f());
    };
  }, []);

  const answer = (action: "done" | "snooze") => {
    const kind = reminder;
    setReminder(null);
    if (!kind) return;
    void invoke("reminder_respond", { kind, action }).catch(() => undefined);
    if (action === "done") {
      engine.perform(kind === "water" ? "drink" : "stretch", 5);
      sfx(kind === "water" ? "gulp" : "pop");
    }
  };

  // Eyes follow the cursor; strokes over the body are pats; hovering opens the cards.
  useEffect(() => {
    let lastX: number | null = null;
    let lastPats = engine.patCount;
    let lastPatSent = 0;
    let openTimer = 0;
    let closeTimer = 0;
    const un = getCurrentWebviewWindow().listen<CursorPayload>("overlay://cursor", ({ payload }) => {
      const body = bodyRect();
      if (!body) return;
      engine.look(
        (payload.x - (body.x + body.width / 2)) / 400,
        (payload.y - (body.y + body.height / 2)) / 400,
      );
      const overBody =
        payload.x >= body.x && payload.x <= body.x + body.width && payload.y >= body.y && payload.y <= body.y + body.height;

      if (overBody && !press.current) {
        if (lastX !== null) {
          engine.stroke(payload.x - lastX);
          const now = performance.now();
          if (engine.patCount > lastPats && now - lastPatSent > 1500) {
            lastPats = engine.patCount;
            lastPatSent = now;
            void invoke("game_event", { kind: "pat" }).catch(() => undefined);
          }
        }
        lastX = payload.x;
      } else {
        lastX = null;
      }

      if (payload.inside && !press.current?.dragging) {
        window.clearTimeout(closeTimer);
        closeTimer = 0;
        if (overBody && !openTimer) openTimer = window.setTimeout(() => setCardsOpen(true), HOVER_OPEN_MS);
      } else {
        window.clearTimeout(openTimer);
        openTimer = 0;
        if (!closeTimer)
          closeTimer = window.setTimeout(() => {
            closeTimer = 0;
            setCardsOpen(false);
          }, HOVER_CLOSE_MS);
      }
    });
    return () => {
      window.clearTimeout(openTimer);
      window.clearTimeout(closeTimer);
      void un.then((f) => f());
    };
  }, [engine, bodyRect]);

  // Drag runs in the Rust core (no OS outline box, no lag); it streams velocity here.
  useEffect(() => {
    const unMove = listen<{ vx: number; vy: number }>("pet://drag", ({ payload }) => {
      if (press.current?.dragging) engine.dragMove(payload.vx, payload.vy);
    });
    const unEnd = listen<{ x: number; y: number }>("pet://drag-end", ({ payload }) => {
      press.current = null;
      engine.dragEnd();
      sfx("boing");
      savePosition(payload.x, payload.y);
      sendHitboxes();
    });
    return () => {
      void unMove.then((f) => f());
      void unEnd.then((f) => f());
    };
  }, [engine, sfx, sendHitboxes]);

  // System-wide typing and scrolling (counts only) from the Rust core.
  useEffect(() => {
    const un = listen<ActivityPayload>("input://activity", ({ payload }) => {
      const taps = Math.min(payload.keys, 8);
      for (let i = 0; i < taps; i++) engine.key();
      if (payload.scroll !== 0) engine.scroll(payload.scroll);
    });
    return () => {
      void un.then((f) => f());
    };
  }, [engine]);

  // Restore the spot the user last dropped the pet, if it is still on a screen.
  useEffect(() => {
    const b = bodyOf(mainKind, classic);
    const h = (PET_SIZE * VB.h) / VB.w;
    // How far the body's centre sits above the window's bottom edge (CSS px).
    void restorePosition(4 + h - (((b.y0 + b.y1) / 2 - VB.y) / VB.h) * h);
    // Once, at launch: switching pets later must not move the window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    press.current = { x: e.screenX, y: e.screenY, dragging: false };
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const p = press.current;
    if (!p || p.dragging) return;
    if (Math.hypot(e.screenX - p.x, e.screenY - p.y) > DRAG_THRESHOLD) {
      p.dragging = true;
      setCardsOpen(false);
      engine.dragStart();
      void invoke("pet_drag_start").catch(() => {
        press.current = null;
        engine.dragEnd();
      });
    }
  };

  const onPointerUp = () => {
    const p = press.current;
    if (p && !p.dragging) {
      press.current = null;
      engine.poke();
      sfx("boing");
    }
  };

  const card = (side: "left" | "right") => ({
    initial: { opacity: 0, scale: 0.94, x: side === "left" ? 14 : -14 },
    animate: { opacity: 1, scale: 1, x: 0 },
    exit: { opacity: 0, scale: 0.96, x: side === "left" ? 8 : -8 },
    transition: { type: "spring" as const, stiffness: 520, damping: 34, mass: 0.7 },
    style: { transformOrigin: side === "left" ? "right center" : "left center" },
    onAnimationComplete: sendHitboxes,
  });

  return (
    <div className="flex h-full w-full items-end justify-center gap-1 pb-1">
      <div className="flex h-full w-[200px] items-end justify-end pb-6">
        <AnimatePresence mode="popLayout" onExitComplete={sendHitboxes}>
          {reminder ? (
            <motion.div key="reminder" {...card("left")}>
              <ReminderBubble ref={bubbleRef} kind={reminder} onDone={() => answer("done")} onSnooze={() => answer("snooze")} />
            </motion.div>
          ) : cardsOpen ? (
            <motion.div key="usage" {...card("left")}>
              <UsageCard ref={usageRef} usage={snapshot.usage} />
            </motion.div>
          ) : (
            <motion.div
              key="companions"
              className="flex items-end gap-1"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              transition={{ type: "spring", stiffness: 420, damping: 30 }}
            >
              {companions.map((c) => (
                <Companion key={c.kind} kind={c.kind} focus={c.focus} name={petName(settings, c.kind)} />
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div
        ref={svgWrap}
        className="shrink-0 cursor-grab touch-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          if (!press.current?.dragging) press.current = null;
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          void invoke("menu_open").catch(() => undefined);
        }}
      >
        <LivePet engine={engine} size={PET_SIZE} equipped={shop.equipped} kind={mainKind} classic={classic} title={petName(settings)} />
      </div>
      <div className="flex h-full w-[200px] items-end justify-start pb-6">
        <AnimatePresence onExitComplete={sendHitboxes}>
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

function savePosition(x: number, y: number) {
  try {
    localStorage.setItem(POS_KEY, JSON.stringify({ x, y }));
  } catch {
    // Storage unavailable: the pet just returns to its default perch next launch.
  }
}

async function restorePosition(lift: number) {
  let saved: { x: number; y: number } | null;
  try {
    const raw = localStorage.getItem(POS_KEY);
    saved = raw ? (JSON.parse(raw) as { x: number; y: number }) : null;
  } catch {
    saved = null;
  }
  if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return;
  const monitors = await availableMonitors();
  const size = await getCurrentWindow().outerSize();
  // The pet stands at the bottom middle of its window; its centre must be on a screen.
  const cx = saved.x + size.width / 2;
  const onScreen = monitors.some((m) => {
    const cy = saved.y + size.height - lift * m.scaleFactor;
    return cx >= m.position.x && cx <= m.position.x + m.size.width && cy >= m.position.y && cy <= m.position.y + m.size.height;
  });
  if (onScreen) await getCurrentWindow().setPosition(new PhysicalPosition(saved.x, saved.y));
}

/** A smaller pet that mirrors another agent's state next to Cloudy. */
function Companion({ kind, focus, name }: { kind: PetKind; focus: PetFocus; name: string }) {
  const engine = usePetController({ agentStatus: focus.status, effort: focus.effort });
  return <LivePet engine={engine} size={120} kind={kind} title={name} />;
}
