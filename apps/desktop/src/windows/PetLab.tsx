import { useEffect, useState } from "react";
import {
  BellRing,
  BookOpen,
  Brain,
  Check,
  CircleAlert,
  Coffee,
  Hand,
  Keyboard,
  MousePointer2,
  Move,
  PartyPopper,
  PenLine,
  Search,
  SquareTerminal,
  Vibrate,
} from "lucide-react";
import {
  CloudyPet,
  EFFORT_LEVELS,
  EFFORT_PROFILES,
  LOOKS,
  LOOK_NAME,
  PetEngine,
  anchorsOf,
  usePetEngine,
  isClassicLook,
  type AgentStatus,
  type Effort,
  type LabAction,
  type PetKind,
  type PetLook,
} from "@cloudy/pet-rig";
import { PetStage } from "../components/PetStage";
import { THEMES, useTheme } from "../lib/theme";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../lib/agents";

const STATUSES: { id: AgentStatus; label: string; icon: typeof Brain }[] = [
  { id: "idle", label: "Idle", icon: Coffee },
  { id: "thinking", label: "Thinking", icon: Brain },
  { id: "reading", label: "Reading files", icon: BookOpen },
  { id: "searching", label: "Searching", icon: Search },
  { id: "running", label: "Running a command", icon: SquareTerminal },
  { id: "writing", label: "Writing code", icon: PenLine },
  { id: "needs-you", label: "Needs you", icon: BellRing },
  { id: "done", label: "Done", icon: PartyPopper },
  { id: "error", label: "Error", icon: CircleAlert },
];

const LAB_ACTIONS: { id: LabAction; label: string }[] = [
  { id: "drag", label: "Drag" },
  { id: "type", label: "Typing" },
  { id: "play", label: "Play" },
  { id: "bored", label: "Bored" },
  { id: "sleep", label: "Sleep" },
];

/** The pet (and Classic look) that wears each look. */
function petFor(look: PetLook): { kind: PetKind; classic?: string } {
  if (look === "tangerine") return { kind: "cloudy" };
  if (look === "axolotl") return { kind: "nova" };
  if (look === "bunny") return { kind: "puff" };
  return { kind: "mochi", classic: look };
}

const STILL = new PetEngine().tick(0);

const GESTURES = [
  { icon: Keyboard, text: "Type anywhere and Cloudy taps along" },
  { icon: MousePointer2, text: "Scroll to make it ride" },
  { icon: Hand, text: "Stroke it side to side three times" },
  { icon: Move, text: "Drag it, then let go" },
  { icon: Vibrate, text: "Shake it fast to make it dizzy" },
];

/** Browser lab for tuning the pet before it moves into the desktop windows. */
export function PetLab() {
  const [status, setStatus] = useState<AgentStatus>(() => readParam("status", STATUSES.map((s) => s.id), "idle"));
  const [effort, setEffort] = useState<Effort>(() => readParam("effort", EFFORT_LEVELS, "medium"));
  const [reducedMotion, setReducedMotion] = useState(
    () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );
  const [theme, setTheme] = useTheme();
  const [look, setLook] = useState<PetLook>(() => readParam("look", LOOKS, KIND_LOOK));
  const [lab, setLab] = useState<LabAction | null>(null);
  const [overlay, setOverlay] = useState(false);
  const [matrix, setMatrix] = useState(() => new URLSearchParams(location.search).has("matrix"));
  const pet = petFor(look);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const profile = EFFORT_PROFILES[effort];

  return (
    <div className="grid h-full grid-cols-1 lg:grid-cols-[1fr_360px]">
      <main className="relative flex min-h-[460px] flex-col">
        <header className="flex items-baseline justify-between px-8 pt-7">
          <h1 className="text-[1.65rem] font-extrabold tracking-[-0.02em]">Cloudy pet lab</h1>
          <p className="text-sm text-muted">
            {STATUSES.find((s) => s.id === status)?.label} · {profile.label} effort
          </p>
        </header>

        <div className="px-8 pt-2">
          <button
            type="button"
            aria-pressed={matrix}
            onClick={() => setMatrix((v) => !v)}
            className="h-8 rounded-full border border-line bg-surface px-3 text-[0.78rem] font-semibold hover:border-accent"
          >
            {matrix ? "One pet" : "All pets, all actions"}
          </button>
        </div>

        {matrix ? (
          <ActionMatrix reducedMotion={reducedMotion} />
        ) : (
        <div className="relative flex-1 px-8 pb-0 pt-4">
          <PetStage
            key={look}
            agentStatus={status}
            effort={effort}
            reducedMotion={reducedMotion}
            size={440}
            equipped={WEAR}
            kind={pet.kind}
            classic={pet.classic}
            lab={lab}
          />
        </div>
        )}

        {/* Taskbar strip: the pet's home turf */}
        <div className="flex h-12 items-center justify-end gap-5 border-t border-line bg-surface px-6 text-sm text-muted">
          <span aria-hidden className="h-2 w-10 rounded-full bg-surface-2" />
          <span aria-hidden className="h-2 w-10 rounded-full bg-surface-2" />
          <time className="font-semibold tabular-nums text-ink" dateTime={now.toISOString()}>
            {now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
          </time>
        </div>
      </main>

      <aside className="flex flex-col gap-7 overflow-y-auto border-line bg-surface p-6 lg:border-l">
        <section aria-labelledby="look-h">
          <h2 id="look-h" className="mb-3 text-[0.95rem] font-bold">Pet</h2>
          <div role="radiogroup" aria-labelledby="look-h" className="grid grid-cols-4 gap-1.5">
            {LOOKS.map((l) => {
              const p = petFor(l);
              return (
                <button
                  key={l}
                  type="button"
                  role="radio"
                  aria-checked={l === look}
                  title={LOOK_NAME[l]}
                  onClick={() => setLook(l)}
                  className={`flex flex-col items-center gap-0.5 rounded-[10px] border p-1.5 text-[0.68rem] font-semibold transition-[border-color,background-color,transform] active:scale-[0.96] ${
                    l === look ? "border-accent bg-accent-soft" : "border-line hover:bg-surface-2"
                  }`}
                >
                  <CloudyPet pose={STILL} size={36} portrait kind={p.kind} classic={p.classic} />
                  <span className="w-full truncate text-center">{LOOK_NAME[l]}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section aria-labelledby="action-h">
          <h2 id="action-h" className="mb-3 text-[0.95rem] font-bold">Hold an action</h2>
          <div className="flex flex-wrap gap-2">
            {LAB_ACTIONS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={lab === id}
                onClick={() => setLab((cur) => (cur === id ? null : id))}
                className={`h-9 rounded-full border px-3 text-[0.82rem] font-semibold transition-[background-color,border-color,transform] active:scale-[0.96] ${
                  lab === id ? "border-transparent bg-accent text-on-accent" : "border-line bg-surface-2 hover:border-accent"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mt-2.5 text-[0.82rem] leading-relaxed text-muted">Tap again to let go. Agent states still apply.</p>
        </section>

        <section aria-labelledby="ref-h">
          <div className="mb-3 flex items-center justify-between">
            <h2 id="ref-h" className="text-[0.95rem] font-bold">Compare with the art</h2>
            <button
              type="button"
              aria-pressed={overlay}
              onClick={() => setOverlay((v) => !v)}
              className="h-8 rounded-full border border-line bg-surface-2 px-3 text-[0.78rem] font-semibold hover:border-accent"
            >
              {overlay ? "Side by side" : "Overlay"}
            </button>
          </div>
          <RefCompare look={look} overlay={overlay} size={150} />
          <div className="mt-3 flex items-end gap-4">
            <RefCompare look={look} overlay={overlay} size={32} />
            <p className="text-[0.78rem] text-muted">Avatar size (32 px). Left: pet, right: reference.</p>
          </div>
        </section>

        <section aria-labelledby="agent-h">
          <h2 id="agent-h" className="mb-3 text-[0.95rem] font-bold">Agent state</h2>
          <div className="flex flex-wrap gap-2">
            {STATUSES.map(({ id, label, icon: Icon }) => {
              const active = id === status;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatus(id)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[0.82rem] font-semibold transition-[background-color,border-color,color,transform] duration-200 active:scale-[0.96] ${
                    active
                      ? "border-transparent bg-accent text-on-accent"
                      : "border-line bg-surface-2 text-ink hover:border-accent"
                  }`}
                >
                  <Icon size={15} strokeWidth={2.2} aria-hidden />
                  {label}
                </button>
              );
            })}
          </div>
        </section>

        <section aria-labelledby="effort-h">
          <h2 id="effort-h" className="mb-3 text-[0.95rem] font-bold">Reasoning effort</h2>
          <div role="radiogroup" aria-labelledby="effort-h" className="grid grid-cols-5 gap-1 rounded-[12px] bg-surface-2 p-1">
            {EFFORT_LEVELS.map((lvl) => {
              const active = lvl === effort;
              const p = EFFORT_PROFILES[lvl];
              return (
                <button
                  key={lvl}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setEffort(lvl)}
                  className={`flex h-10 flex-col items-center justify-center rounded-[9px] text-[0.78rem] font-bold transition-[background-color,box-shadow,color] duration-200 ${
                    active ? "bg-surface text-ink shadow-[var(--shadow)]" : "text-muted hover:text-ink"
                  }`}
                >
                  <span className="mb-0.5 h-1.5 w-1.5 rounded-full" style={{ background: p.auraColor }} aria-hidden />
                  {lvl === "xhigh" ? "XHigh" : p.label}
                </button>
              );
            })}
          </div>
          <p className="mt-2.5 text-[0.82rem] leading-relaxed text-muted">
            Pick a working state to see effort: calm at Low, hyper at Max.
          </p>
        </section>

        <section aria-labelledby="theme-h">
          <h2 id="theme-h" className="mb-3 text-[0.95rem] font-bold">Menu theme</h2>
          <div role="radiogroup" aria-labelledby="theme-h" className="grid grid-cols-5 gap-2">
            {THEMES.map((t) => {
              const active = t.id === theme;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={t.label}
                  title={t.label}
                  onClick={() => setTheme(t.id)}
                  className={`relative grid h-11 place-items-center rounded-[10px] border transition-transform duration-200 active:scale-95 ${
                    active ? "border-accent" : "border-line"
                  }`}
                  style={{ background: t.swatch[0] }}
                >
                  <span className="h-4 w-4 rounded-full" style={{ background: t.swatch[1] }} aria-hidden />
                  {active && (
                    <Check size={12} strokeWidth={3} className="absolute right-1 top-1" style={{ color: t.swatch[1] }} aria-hidden />
                  )}
                </button>
              );
            })}
          </div>
        </section>

        <section aria-labelledby="motion-h" className="flex items-center justify-between gap-4">
          <div>
            <h2 id="motion-h" className="text-[0.95rem] font-bold">Reduce motion</h2>
            <p className="text-[0.82rem] text-muted">Softer reactions, no shaking.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={reducedMotion}
            aria-labelledby="motion-h"
            onClick={() => setReducedMotion((v) => !v)}
            className={`relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200 ${reducedMotion ? "bg-accent" : "bg-surface-2 ring-1 ring-line"}`}
          >
            <span
              className="absolute top-1 h-5 w-5 rounded-full bg-surface shadow transition-[left] duration-200"
              style={{ left: reducedMotion ? 26 : 4 }}
            />
          </button>
        </section>

        {isTauri() && (
          <section aria-labelledby="preview-h">
            <h2 id="preview-h" className="mb-3 text-[0.95rem] font-bold">Preview reminders</h2>
            <div className="flex flex-wrap gap-2">
              {(["water", "stretch", "eyes", "posture"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => void invoke("reminder_preview", { kind: k })}
                  className="h-9 rounded-full border border-line bg-surface-2 px-3 text-[0.82rem] font-semibold capitalize transition-[border-color,transform] hover:border-accent active:scale-[0.96]"
                >
                  {k}
                </button>
              ))}
            </div>
          </section>
        )}

        <section aria-labelledby="try-h">
          <h2 id="try-h" className="mb-3 text-[0.95rem] font-bold">Try it</h2>
          <ul className="flex flex-col gap-2.5">
            {GESTURES.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-3 text-[0.88rem]">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-accent-soft text-accent">
                  <Icon size={16} strokeWidth={2.2} aria-hidden />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}

/** Open on a pet with ?look=seal or ?kind=puff|nova|mochi (&classic=pup). */
const KIND = readParam("kind", ["cloudy", "puff", "nova", "mochi"] as const, "cloudy");
const CLASSIC_PARAM = new URLSearchParams(location.search).get("classic");
const KIND_LOOK: PetLook =
  KIND === "cloudy" ? "tangerine" : KIND === "nova" ? "axolotl" : KIND === "puff" ? "bunny" : isClassicLook(CLASSIC_PARAM) ? CLASSIC_PARAM : "vanilla";

const MATRIX_COLS: (LabAction | null)[] = [null, "drag", "type", "play", "bored", "sleep"];

/** Every pet in every action at once, to check motion side by side. */
function ActionMatrix({ reducedMotion }: { reducedMotion: boolean }) {
  return (
    <div className="flex-1 overflow-auto px-8 py-4">
      <table className="border-separate border-spacing-1 text-[0.75rem]">
        <thead>
          <tr>
            <th />
            <th className="font-semibold text-muted">Reference</th>
            <th className="font-semibold text-muted">32 px</th>
            {MATRIX_COLS.map((c) => (
              <th key={c ?? "neutral"} className="font-semibold text-muted">
                {c ? LAB_ACTIONS.find((a) => a.id === c)!.label : "Neutral"}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {LOOKS.map((l) => (
            <tr key={l}>
              <th className="pr-2 text-left font-semibold">{LOOK_NAME[l]}</th>
              <td className="rounded-[8px] bg-surface-2">
                <RefCompare look={l} overlay={false} size={86} only="ref" />
              </td>
              <td className="rounded-[8px] bg-surface-2 px-1">
                <RefCompare look={l} overlay={false} size={32} />
              </td>
              {MATRIX_COLS.map((c) => (
                <td key={c ?? "neutral"} className="rounded-[8px] bg-surface-2">
                  <MatrixCell look={l} action={c} reducedMotion={reducedMotion} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MatrixCell({ look, action, reducedMotion }: { look: PetLook; action: LabAction | null; reducedMotion: boolean }) {
  const p = petFor(look);
  const { pose, engine } = usePetEngine({ agentStatus: "idle", effort: "medium", reducedMotion });
  useEffect(() => engine.setLab(action), [engine, action]);
  // Neutral uses the same framing as the reference column, so they line up.
  if (!action) return <CloudyPet pose={STILL} size={86} portrait kind={p.kind} classic={p.classic} />;
  return <CloudyPet pose={pose} size={96} kind={p.kind} classic={p.classic} equipped={WEAR} />;
}

/**
 * The pet's neutral pose next to (or over) its reference PNG, framed the
 * same way: both fill the same box around the sprite's bounds.
 */
function RefCompare({ look, overlay, size, only }: { look: PetLook; overlay: boolean; size: number; only?: "ref" }) {
  const p = petFor(look);
  const b = anchorsOf(look).box;
  const pad = 0.6;
  const inner = (Math.max(b.w, b.h) / (Math.max(b.w, b.h) + pad * 2)) * size;
  const ref = (
    <img
      src={`/pet-refs/${look}.png`}
      alt={`${LOOK_NAME[look]} reference art`}
      className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 object-contain"
      style={{ width: inner, height: inner, imageRendering: size < 64 ? "auto" : "pixelated", opacity: overlay ? 0.5 : 1 }}
    />
  );
  const sprite = <CloudyPet pose={STILL} size={size} portrait kind={p.kind} classic={p.classic} />;
  if (only === "ref") return <div className="relative" style={{ width: size, height: size }}>{ref}</div>;
  if (overlay) {
    return (
      <div className="relative" style={{ width: size, height: size }}>
        {sprite}
        {ref}
      </div>
    );
  }
  return (
    <div className="flex gap-2">
      <div className="rounded-[8px] bg-surface-2" style={{ width: size, height: size }}>{sprite}</div>
      <div className="relative rounded-[8px] bg-surface-2" style={{ width: size, height: size }}>{ref}</div>
    </div>
  );
}

/** Preview outfits with ?wear=party_hat,coffee,kitten */
const WEAR = (new URLSearchParams(location.search).get("wear") ?? "").split(",").filter(Boolean);

/** Lets the lab open in a given state, e.g. ?status=writing&effort=max. */
function readParam<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const v = new URLSearchParams(location.search).get(key);
  return allowed.includes(v as T) ? (v as T) : fallback;
}
