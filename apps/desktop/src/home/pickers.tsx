import { useState } from "react";
import { Check } from "lucide-react";
import { CloudyPet, LivePet, PetEngine, usePetController, type PetKind } from "@cloudy/pet-rig";
import { PET_LABEL, useSettings, type AppMode } from "../lib/settings";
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
