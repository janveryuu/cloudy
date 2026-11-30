import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, Keyboard, MousePointerClick, PanelTop, ShieldCheck } from "lucide-react";
import { CloudyPet, usePetEngine, type PetKind } from "@cloudy/pet-rig";
import { AgentsView } from "../components/AgentsView";
import { PET_LABEL, useSettings } from "../lib/settings";
import { useTheme } from "../lib/theme";

const STEPS = ["pet", "typing", "agents", "done"] as const;
type Step = (typeof STEPS)[number];
const KINDS: PetKind[] = ["cloudy", "puff", "nova", "mochi"];

/** First-run onboarding: pick a pet, opt into typing reactions, connect agents. */
export function WelcomeWindow() {
  useTheme();
  const [settings, set] = useSettings();
  const [step, setStep] = useState<Step>("pet");
  const index = STEPS.indexOf(step);
  const { pose, engine } = usePetEngine({ agentStatus: "idle", effort: "medium" });
  const kind = settings["pet.main"];

  useEffect(() => {
    engine.perform(step === "done" ? "cheer" : "stretch");
  }, [step, engine]);

  const next = () => setStep(STEPS[Math.min(STEPS.length - 1, index + 1)] ?? "done");
  const finish = () => {
    set("onboarded", "1");
    void getCurrentWindow().hide();
  };

  return (
    <div className="h-full w-full p-3">
      <div className="flex h-full flex-col overflow-hidden rounded-[24px] border border-line bg-surface text-ink shadow-[var(--shadow)]">
        <header className="flex items-center justify-between px-6 pt-5" data-tauri-drag-region>
          <div className="flex gap-1.5" aria-label={`Step ${index + 1} of ${STEPS.length}`}>
            {STEPS.map((s, i) => (
              <span key={s} className={`h-1.5 rounded-full transition-all duration-300 ${i <= index ? "w-6 bg-accent" : "w-1.5 bg-surface-2"}`} />
            ))}
          </div>
          {step !== "done" && (
            <button type="button" onClick={finish} className="text-[0.8rem] font-semibold text-muted hover:text-ink">
              Skip setup
            </button>
          )}
        </header>

        <div className="grid place-items-center pt-2">
          <CloudyPet pose={pose} size={170} kind={kind} />
        </div>

        <div className="relative min-h-0 flex-1 px-6">
          <AnimatePresence mode="wait" initial={false}>
            <motion.section
              key={step}
              initial={{ opacity: 0, x: 28 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -28 }}
              transition={{ type: "spring", stiffness: 420, damping: 36 }}
              className="flex h-full flex-col"
            >
              {step === "pet" && (
                <>
                  <h1 className="text-[1.5rem] font-black tracking-[-0.02em]">Pick your buddy</h1>
                  <p className="mt-1 text-[0.9rem] text-muted">Each pet follows one AI agent. You can change this any time.</p>
                  <div role="radiogroup" aria-label="Main pet" className="mt-4 grid grid-cols-2 gap-2">
                    {KINDS.map((k) => (
                      <button
                        key={k}
                        type="button"
                        role="radio"
                        aria-checked={kind === k}
                        onClick={() => {
                          set("pet.main", k);
                          set("pet.name", PET_LABEL[k].name);
                        }}
                        className={`flex items-center gap-3 rounded-[14px] border p-3 text-left transition-[border-color,background-color] ${
                          kind === k ? "border-accent bg-accent-soft" : "border-line hover:bg-surface-2"
                        }`}
                      >
                        <MiniPet kind={k} />
                        <span>
                          <span className="block text-[0.92rem] font-bold">{PET_LABEL[k].name}</span>
                          <span className="block text-[0.74rem] leading-snug text-muted">{PET_LABEL[k].blurb}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {step === "typing" && (
                <>
                  <h1 className="text-[1.5rem] font-black tracking-[-0.02em]">Type along together?</h1>
                  <p className="mt-1 text-[0.9rem] leading-relaxed text-muted">
                    Your pet can tap along when you type and ride along when you scroll.
                  </p>
                  <p className="mt-4 flex gap-2.5 rounded-[14px] bg-accent-soft p-3.5 text-[0.84rem] leading-snug">
                    <ShieldCheck size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                    It only counts that a key was pressed. It never sees which key, and nothing leaves your PC.
                  </p>
                  <div className="mt-4 flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        set("activity.enabled", "1");
                        next();
                      }}
                      className="flex h-11 flex-1 items-center justify-center gap-2 rounded-[12px] bg-accent font-bold text-on-accent transition-transform active:scale-[0.98]"
                    >
                      <Keyboard size={17} aria-hidden /> Turn it on
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        set("activity.enabled", "0");
                        next();
                      }}
                      className="h-11 flex-1 rounded-[12px] border border-line font-bold transition-[background-color,transform] hover:bg-surface-2 active:scale-[0.98]"
                    >
                      Not now
                    </button>
                  </div>
                </>
              )}

              {step === "agents" && (
                <>
                  <h1 className="text-[1.5rem] font-black tracking-[-0.02em]">Connect your agents</h1>
                  <p className="mb-3 mt-1 text-[0.9rem] text-muted">Your pet reacts when they work, need you, or finish.</p>
                  <div className="-mx-1 min-h-0 flex-1 overflow-y-auto">
                    <AgentsView />
                  </div>
                </>
              )}

              {step === "done" && (
                <>
                  <h1 className="text-[1.5rem] font-black tracking-[-0.02em]">You're all set</h1>
                  <ul className="mt-3 flex flex-col gap-2.5 text-[0.88rem]">
                    <Tip icon={<MousePointerClick size={17} />} text={`Right-click ${settings["pet.name"]} for the menu, store and settings.`} />
                    <Tip icon={<PanelTop size={17} />} text="Hover the top of your screen to open the island." />
                    <Tip icon={<Check size={17} />} text="Drink water when it asks. You'll both level up." />
                  </ul>
                </>
              )}
            </motion.section>
          </AnimatePresence>
        </div>

        <footer className="flex justify-end gap-2 px-6 pb-5 pt-3">
          {step === "pet" || step === "agents" ? (
            <button type="button" onClick={next} className="h-11 rounded-[12px] bg-accent px-6 font-bold text-on-accent transition-transform active:scale-[0.98]">
              Continue
            </button>
          ) : step === "done" ? (
            <button type="button" onClick={finish} className="h-11 rounded-[12px] bg-accent px-6 font-bold text-on-accent transition-transform active:scale-[0.98]">
              Start with {settings["pet.name"]}
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}

function Tip({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <li className="flex items-start gap-3">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-accent-soft text-accent" aria-hidden>
        {icon}
      </span>
      <span className="pt-1.5">{text}</span>
    </li>
  );
}

function MiniPet({ kind }: { kind: PetKind }) {
  const { pose } = usePetEngine({ agentStatus: "idle", effort: "low" });
  return <CloudyPet pose={pose} size={52} kind={kind} portrait />;
}

