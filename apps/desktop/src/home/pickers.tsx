import { useState } from "react";
import { Check, Code2, Coffee, TriangleAlert } from "lucide-react";
import { CloudyPet, LivePet, PetEngine, usePetController, type PetKind } from "@cloudy/pet-rig";
import { PET_LABEL, useSettings, type AppMode, type HomeTheme } from "../lib/settings";
import { useT } from "../lib/i18n";
import { MODE_LABEL } from "./companions";

const KINDS: PetKind[] = ["cloudy", "puff", "nova", "mochi"];
const STILL = new PetEngine().tick(0);

/** Four big pet cards. The selected one is alive, the rest rest still. */
export function PetChooser({ onPick }: { onPick?: (k: PetKind) => void }) {
  const [settings, set] = useSettings();
  const t = useT();
  const current = settings["pet.main"];
  return (
    <div role="radiogroup" aria-label="Main pet" className="grid grid-cols-4 gap-3">
      {KINDS.map((k) => {
        const on = current === k;
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => {
              set("pet.main", k);
              set("pet.name", PET_LABEL[k].name);
              onPick?.(k);
            }}
            className={`glass-card glass-card-hover relative flex flex-col items-center px-3 pb-4 pt-2 text-center ${on ? "!border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : ""}`}
          >
            {on && (
              <span className="btn-accent absolute right-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full" aria-hidden>
                <Check size={13} strokeWidth={3} />
              </span>
            )}
            <span className="grid h-[104px] place-items-center">
              {on ? <AlivePet kind={k} classic={settings["pet.classic"]} /> : <CloudyPet pose={STILL} size={92} portrait kind={k} classic={settings["pet.classic"]} />}
            </span>
            <span className="text-[0.98rem] font-extrabold">{PET_LABEL[k].name}</span>
            <span className="mt-0.5 text-[0.76rem] leading-snug text-muted">{t(`blurb.${k}`)}</span>
          </button>
        );
      })}
    </div>
  );
}

function AlivePet({ kind, classic }: { kind: PetKind; classic: string }) {
  const engine = usePetController({ agentStatus: "idle", effort: "medium" });
  return <LivePet engine={engine} size={92} portrait kind={kind} classic={classic} />;
}

/** Rename the pet. Letters, spaces, apostrophes and hyphens; saved when you leave the field. */
export function PetNameField() {
  const [settings, set] = useSettings();
  const [draft, setDraft] = useState(settings["pet.name"]);
  const [focused, setFocused] = useState(false);
  const clean = draft.replace(/\s+/g, " ").trim();
  const invalid = clean.length === 0 ? "Give your pet a name." : clean.length > 24 ? "Keep it to 24 characters." : null;
  const save = () => {
    setFocused(false);
    if (!invalid && clean !== settings["pet.name"]) set("pet.name", clean);
  };
  return (
    <label className="block">
      <span className="mb-1.5 block text-[0.8rem] font-bold text-muted">Pet name</span>
      <input
        value={focused ? draft : settings["pet.name"]}
        maxLength={30}
        autoComplete="off"
        spellCheck={false}
        onFocus={() => {
          setDraft(settings["pet.name"]);
          setFocused(true);
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        aria-invalid={!!invalid}
        aria-describedby="pet-name-hint"
        className="h-11 w-full rounded-[14px] border border-[var(--card-border)] bg-[var(--card)] px-4 text-[0.95rem] font-semibold outline-none transition-shadow focus:ring-2 focus:ring-[var(--ring)]"
      />
      <span id="pet-name-hint" className={`mt-1 block text-[0.76rem] ${invalid && focused ? "font-semibold text-accent" : "text-muted"}`}>
        {invalid && focused ? invalid : "Shown in the menu and the island."}
      </span>
    </label>
  );
}

/** Pet + island / pet only / island only, with a tiny desktop sketch for each. */
export function ModePicker({ value, onChange }: { value: AppMode; onChange: (m: AppMode) => void }) {
  const [settings] = useSettings();
  return (
    <div role="radiogroup" aria-label="Companions" className="grid grid-cols-3 gap-3">
      {(["both", "pet", "island"] as const).map((m) => {
        const on = value === m;
        const [pet, island] = m === "both" ? [true, true] : m === "pet" ? [true, false] : [false, true];
        return (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(m)}
            className={`glass-card glass-card-hover flex flex-col p-3.5 text-left ${on ? "!border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : ""}`}
          >
            {/* Desktop sketch */}
            <span className="relative block h-[118px] overflow-hidden rounded-[14px] border border-[var(--card-border)] bg-surface-2" aria-hidden>
              {island && <span className="absolute left-1/2 top-2.5 h-4 w-[72px] -translate-x-1/2 rounded-full bg-[#141016] shadow-md" />}
              <span className="absolute inset-x-0 bottom-0 h-5 bg-[color-mix(in_srgb,var(--text)_14%,transparent)]" />
              {pet && (
                <span className="absolute bottom-2 left-[58%]">
                  <CloudyPet pose={STILL} size={46} portrait kind={settings["pet.main"]} classic={settings["pet.classic"]} />
                </span>
              )}
            </span>
            <span className="mt-3 flex items-center justify-between gap-2">
              <span className="text-[0.95rem] font-extrabold">{MODE_LABEL[m].title}</span>
              {on && (
                <span className="btn-accent grid h-5 w-5 place-items-center rounded-full" aria-hidden>
                  <Check size={12} strokeWidth={3} />
                </span>
              )}
            </span>
            <span className="mt-0.5 text-[0.78rem] leading-snug text-muted">{MODE_LABEL[m].body}</span>
          </button>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------ desktop setup

/** What's on the desktop: the app mode plus the dock, as one choice. */
export type DesktopSetup = "pet" | "both" | "all" | "island";

export const DESKTOP_LABEL: Record<DesktopSetup, { title: string; body: string }> = {
  pet: { title: "Pet only", body: "Just your pet, sitting on the taskbar." },
  both: { title: "Pet + island", body: "Your pet plus the notch island: clock, music, focus, agents." },
  all: { title: "Pet + island + dock", body: "The full Cloudy desktop. The dock replaces the Windows taskbar." },
  island: { title: "Island only", body: "Just the notch island at the top of the screen." },
};

export function useDesktopSetup() {
  const [settings, set] = useSettings();
  const mode = settings["app.mode"];
  const value: DesktopSetup = settings["dock.enabled"] === "1" && mode === "both" ? "all" : mode;
  const choose = (v: DesktopSetup) => {
    set("app.mode", (v === "all" ? "both" : v) as AppMode);
    set("dock.enabled", v === "all" ? "1" : "0");
  };
  return [value, choose] as const;
}

/** Big visual cards with a sketch of each desktop. */
export function DesktopPicker({ withIsland = false }: { withIsland?: boolean }) {
  const [settings] = useSettings();
  const [value, choose] = useDesktopSetup();
  const options: DesktopSetup[] = withIsland ? ["pet", "both", "all", "island"] : ["pet", "both", "all"];
  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="On your desktop" className={`grid gap-3 ${withIsland ? "grid-cols-2 @3xl:grid-cols-4" : "grid-cols-3"}`}>
        {options.map((m) => {
          const on = value === m;
          const pet = m !== "island";
          const island = m !== "pet";
          const dock = m === "all";
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => choose(m)}
              className={`glass-card glass-card-hover flex flex-col p-3.5 text-left ${on ? "!border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : ""}`}
            >
              <span className="relative block h-[118px] overflow-hidden rounded-[14px] border border-[var(--card-border)] bg-surface-2" aria-hidden>
                {island && <span className="absolute left-1/2 top-2.5 h-4 w-[72px] -translate-x-1/2 rounded-full bg-[#141016] shadow-md" />}
                {dock ? (
                  <span className="absolute bottom-1.5 left-1/2 flex h-6 w-[78%] -translate-x-1/2 items-center gap-1 rounded-[9px] bg-[var(--card-hover)] px-1.5 shadow-md ring-1 ring-[var(--card-border)]">
                    <span className="h-3.5 w-5 rounded-[5px] bg-accent-soft" />
                    {[0, 1, 2, 3].map((i) => (
                      <span key={i} className="h-3.5 w-3.5 rounded-[4px] bg-[color-mix(in_srgb,var(--text)_22%,transparent)]" />
                    ))}
                  </span>
                ) : (
                  <span className="absolute inset-x-0 bottom-0 h-5 bg-[color-mix(in_srgb,var(--text)_14%,transparent)]" />
                )}
                {pet && (
                  <span className={`absolute ${dock ? "bottom-[22px] left-[14%]" : "bottom-2 left-[58%]"}`}>
                    <CloudyPet pose={STILL} size={dock ? 38 : 46} portrait kind={settings["pet.main"]} classic={settings["pet.classic"]} />
                  </span>
                )}
              </span>
              <span className="mt-3 flex items-center justify-between gap-2">
                <span className="text-[0.95rem] font-extrabold">{DESKTOP_LABEL[m].title}</span>
                {on && (
                  <span className="btn-accent grid h-5 w-5 shrink-0 place-items-center rounded-full" aria-hidden>
                    <Check size={12} strokeWidth={3} />
                  </span>
                )}
              </span>
              <span className="mt-0.5 text-[0.78rem] leading-snug text-muted">{DESKTOP_LABEL[m].body}</span>
            </button>
          );
        })}
      </div>
      {value === "all" && (
        <p role="note" className="flex gap-2 rounded-[14px] bg-accent-soft px-3.5 py-2.5 text-[0.8rem] leading-snug">
          <TriangleAlert size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden />
          <span>
            The dock hides the Windows taskbar while Cloudy runs. Press <kbd className="rounded bg-surface px-1 font-bold">Ctrl+Alt+Shift+R</kbd> any time to bring the taskbar back. Quitting Cloudy restores it too.
          </span>
        </p>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ theme

const HUE_LABEL: Record<HomeTheme, { title: string; body: string; swatch: string }> = {
  sakura: { title: "Sakura Glass", body: "Soft petal pink, warm and cosy.", swatch: "linear-gradient(135deg,#ffd0df,#c63d6c)" },
  azure: { title: "Azure Glass", body: "Deep azure with a cyan glow, crisp and calm.", swatch: "linear-gradient(135deg,#9ae6ff,#1f56d6)" },
};

/** Sakura or Azure, each as a tiny live preview of Home. */
export function HueChooser() {
  const [settings, set] = useSettings();
  return (
    <div role="radiogroup" aria-label="Theme" className="grid grid-cols-2 gap-3">
      {(["sakura", "azure"] as const).map((h) => {
        const on = settings["home.theme"] === h;
        return (
          <button
            key={h}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => set("home.theme", h)}
            className={`glass-card glass-card-hover flex flex-col p-3.5 text-left ${on ? "!border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : ""}`}
          >
            <span className="relative block h-[120px] overflow-hidden rounded-[14px] p-2.5" style={{ background: HUE_LABEL[h].swatch }} aria-hidden>
              <span className="flex h-full gap-2">
                <span className="w-1/4 rounded-[9px] bg-white/55 ring-1 ring-white/70" />
                <span className="flex flex-1 flex-col gap-2 rounded-[9px] bg-white/45 p-2 ring-1 ring-white/70">
                  <span className="h-2.5 w-2/3 rounded-full bg-white/80" />
                  <span className="flex-1 rounded-[7px] bg-white/55" />
                </span>
              </span>
            </span>
            <span className="mt-3 flex items-center justify-between gap-2">
              <span className="text-[0.95rem] font-extrabold">{HUE_LABEL[h].title}</span>
              {on && (
                <span className="btn-accent grid h-5 w-5 place-items-center rounded-full" aria-hidden>
                  <Check size={12} strokeWidth={3} />
                </span>
              )}
            </span>
            <span className="mt-0.5 text-[0.78rem] leading-snug text-muted">{HUE_LABEL[h].body}</span>
          </button>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------- user kind

const KIND_LABEL = {
  dev: { title: "Developer", body: "I work with AI coding agents like Claude, Codex or Gemini. Show me what they're doing.", icon: Code2 },
  everyday: { title: "Everyday", body: "Focus, music, healthy breaks and a little desk buddy. No coding tools.", icon: Coffee },
} as const;

export function KindChooser() {
  const [settings, set] = useSettings();
  return (
    <div role="radiogroup" aria-label="How you'll use Cloudy" className="grid grid-cols-2 gap-3">
      {(["dev", "everyday"] as const).map((k) => {
        const on = settings["user.kind"] === k;
        const Icon = KIND_LABEL[k].icon;
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => set("user.kind", k)}
            className={`glass-card glass-card-hover flex flex-col gap-3 p-5 text-left ${on ? "!border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : ""}`}
          >
            <span className="flex items-center justify-between">
              <span className="grid h-12 w-12 place-items-center rounded-[15px] bg-accent-soft text-accent" aria-hidden>
                <Icon size={22} />
              </span>
              {on && (
                <span className="btn-accent grid h-6 w-6 place-items-center rounded-full" aria-hidden>
                  <Check size={13} strokeWidth={3} />
                </span>
              )}
            </span>
            <span className="text-[1.08rem] font-extrabold">{KIND_LABEL[k].title}</span>
            <span className="text-[0.84rem] leading-snug text-muted">{KIND_LABEL[k].body}</span>
          </button>
        );
      })}
    </div>
  );
}
