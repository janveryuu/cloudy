import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, EyeOff, Keyboard, MousePointerClick, PanelTop, Power, ShieldCheck, Sparkles } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { AgentsView, Switch } from "../components/AgentsView";
import { ClassicPicker } from "../components/ClassicPicker";
import { isTauri } from "../lib/agents";
import { CloudyPet, usePetEngine, type PetKind } from "@cloudy/pet-rig";
import { PET_LABEL, useSettings } from "../lib/settings";
import { useTheme } from "../lib/theme";
import { useT, type StringKey } from "../lib/i18n";

const STEPS = ["pet", "privacy", "typing", "nudges", "agents", "done"] as const;
type Step = (typeof STEPS)[number];
const KINDS: PetKind[] = ["cloudy", "puff", "nova", "mochi"];

/** First-run onboarding: pick a pet, opt into typing reactions, connect agents. */
export function WelcomeWindow() {
  useTheme();
  const [settings, set] = useSettings();
  const t = useT();
  const saved = settings["onboarding.step"] as Step;
  const [step, setStepState] = useState<Step>("pet");
  // Resume where the user left off if they quit mid-setup.
  const [resumed, setResumed] = useState(false);
  if (!resumed && saved !== "pet" && STEPS.includes(saved)) {
    setResumed(true);
    setStepState(saved);
  }
  const setStep = (s: Step) => {
    setStepState(s);
    set("onboarding.step", s);
  };
  const index = STEPS.indexOf(step);
  const { pose, engine } = usePetEngine({ agentStatus: "idle", effort: "medium" });
  const kind = settings["pet.main"];

  useEffect(() => {
    engine.perform(step === "done" ? "cheer" : "stretch");
  }, [step, engine]);

  const next = () => setStep(STEPS[Math.min(STEPS.length - 1, index + 1)] ?? "done");
  const finish = () => {
    set("onboarded", "1");
    set("onboarding.step", "pet");
    void getCurrentWindow().hide();
  };

  return (
    <div className="h-full w-full p-3">
      <div className="flex h-full flex-col overflow-hidden rounded-[24px] border border-line bg-surface text-ink shadow-[var(--shadow)]">
        <header className="flex items-center justify-between px-6 pt-5" data-tauri-drag-region>
          <div className="flex gap-1.5" aria-label={t("welcome.step", { a: index + 1, b: STEPS.length })}>
            {STEPS.map((s, i) => (
              <span key={s} className={`h-1.5 rounded-full transition-all duration-300 ${i <= index ? "w-6 bg-accent" : "w-1.5 bg-surface-2"}`} />
            ))}
          </div>
          {step !== "done" && (
            <button type="button" onClick={finish} className="text-[0.8rem] font-semibold text-muted hover:text-ink">
              {t("welcome.skip")}
            </button>
          )}
        </header>

        <div className="grid place-items-center pt-2">
          <CloudyPet pose={pose} size={170} kind={kind} classic={settings["pet.classic"]} />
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
                  <h1 className="text-[1.5rem] font-black tracking-[-0.02em]">{t("welcome.pet.title")}</h1>
                  <p className="mt-1 text-[0.9rem] text-muted">{t("welcome.pet.body")}</p>
                  <div role="radiogroup" aria-label={t("pet.main")} className="mt-4 grid grid-cols-2 gap-2">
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
                        <MiniPet kind={k} classic={settings["pet.classic"]} />
                        <span>
                          <span className="block text-[0.92rem] font-bold">{PET_LABEL[k].name}</span>
                          <span className="block text-[0.74rem] leading-snug text-muted">{t(`blurb.${k}`)}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                  <p className="mb-1 mt-3 text-[0.78rem] font-bold text-muted">{t("pet.classic")}</p>
                  <ClassicPicker size={36} />
                </>
              )}

              {step === "privacy" && (
                <>
                  <h1 className="text-[1.5rem] font-black tracking-[-0.02em]">{t("welcome.privacy.title")}</h1>
                  <p className="mt-1 text-[0.9rem] text-muted">{t("welcome.privacy.body")}</p>
                  <ul className="mt-4 flex flex-col gap-2.5 text-[0.86rem] leading-snug">
                    <Tip icon={<EyeOff size={17} />} text={t("welcome.privacy.1")} />
                    <Tip icon={<ShieldCheck size={17} />} text={t("welcome.privacy.2")} />
                    <Tip icon={<Sparkles size={17} />} text={t("welcome.privacy.3")} />
                  </ul>
                </>
              )}

              {step === "nudges" && <Nudges autostart={settings.autostart === "1"} onAutostart={(on) => set("autostart", on ? "1" : "0")} />}

              {step === "typing" && (
                <>
                  <h1 className="text-[1.5rem] font-black tracking-[-0.02em]">{t("welcome.typing.title")}</h1>
                  <p className="mt-1 text-[0.9rem] leading-relaxed text-muted">
                    {t("welcome.typing.body")}
                  </p>
                  <p className="mt-4 flex gap-2.5 rounded-[14px] bg-accent-soft p-3.5 text-[0.84rem] leading-snug">
                    <ShieldCheck size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                    {t("welcome.typing.promise")}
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
                      <Keyboard size={17} aria-hidden /> {t("welcome.typing.on")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        set("activity.enabled", "0");
                        next();
                      }}
                      className="h-11 flex-1 rounded-[12px] border border-line font-bold transition-[background-color,transform] hover:bg-surface-2 active:scale-[0.98]"
                    >
                      {t("welcome.typing.off")}
                    </button>
                  </div>
                </>
              )}

              {step === "agents" && (
                <>
                  <h1 className="text-[1.5rem] font-black tracking-[-0.02em]">{t("welcome.agents.title")}</h1>
                  <p className="mb-3 mt-1 text-[0.9rem] text-muted">{t("welcome.agents.body")}</p>
                  <div className="-mx-1 min-h-0 flex-1 overflow-y-auto">
                    <AgentsView />
                  </div>
                </>
              )}

              {step === "done" && (
                <>
                  <h1 className="text-[1.5rem] font-black tracking-[-0.02em]">{t("welcome.done.title")}</h1>
                  <ul className="mt-3 flex flex-col gap-2.5 text-[0.88rem]">
                    <Tip icon={<MousePointerClick size={17} />} text={t("welcome.done.menu", { name: settings["pet.name"] })} />
                    <Tip icon={<PanelTop size={17} />} text={t("welcome.done.island")} />
                    <Tip icon={<Check size={17} />} text={t("welcome.done.water")} />
                  </ul>
                </>
              )}
            </motion.section>
          </AnimatePresence>
        </div>

        <footer className="flex justify-end gap-2 px-6 pb-5 pt-3">
          {step !== "pet" && step !== "done" && (
            <button type="button" onClick={() => setStep(STEPS[Math.max(0, index - 1)] ?? "pet")} className="h-11 rounded-[12px] px-4 font-semibold text-muted hover:bg-surface-2 hover:text-ink">
              {t("welcome.back")}
            </button>
          )}
          {step === "pet" || step === "privacy" || step === "nudges" || step === "agents" ? (
            <button type="button" onClick={next} className="h-11 rounded-[12px] bg-accent px-6 font-bold text-on-accent transition-transform active:scale-[0.98]">
              {t("welcome.continue")}
            </button>
          ) : step === "done" ? (
            <button type="button" onClick={finish} className="h-11 rounded-[12px] bg-accent px-6 font-bold text-on-accent transition-transform active:scale-[0.98]">
              {t("welcome.start", { name: settings["pet.name"] })}
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}

interface Rule {
  kind: "water" | "stretch" | "eyes" | "posture";
  enabled: boolean;
  intervalMin: number;
}

const NUDGE_LABEL: Record<Rule["kind"], StringKey> = {
  water: "reminder.water",
  stretch: "reminder.stretch",
  eyes: "reminder.eyes",
  posture: "reminder.posture",
};

function Nudges({ autostart, onAutostart }: { autostart: boolean; onAutostart: (on: boolean) => void }) {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const t = useT();
  useEffect(() => {
    if (!isTauri()) return;
    void invoke<Rule[]>("reminders_get").then(setRules).catch(() => setRules([]));
  }, []);
  const toggle = (r: Rule, on: boolean) => {
    setRules((all) => all?.map((x) => (x.kind === r.kind ? { ...x, enabled: on } : x)) ?? null);
    void invoke<Rule[]>("reminders_set", { kind: r.kind, enabled: on, intervalMin: r.intervalMin }).then(setRules).catch(() => undefined);
  };
  return (
    <>
      <h1 className="text-[1.5rem] font-black tracking-[-0.02em]">{t("welcome.nudges.title")}</h1>
      <p className="mt-1 text-[0.9rem] text-muted">{t("welcome.nudges.body")}</p>
      <ul className="mt-3 flex flex-col gap-1.5">
        {rules === null
          ? [0, 1, 2, 3].map((i) => <li key={i} className="h-11 animate-pulse rounded-[12px] bg-surface-2" />)
          : rules.map((r) => (
              <li key={r.kind} className="flex h-11 items-center justify-between rounded-[12px] bg-surface-2 px-3">
                <span className="text-[0.88rem] font-semibold">
                  {t(NUDGE_LABEL[r.kind])} <span className="font-normal text-muted">· {t("welcome.nudges.every", { n: r.intervalMin })}</span>
                </span>
                <Switch on={r.enabled} label={t(NUDGE_LABEL[r.kind])} onChange={(on) => toggle(r, on)} />
              </li>
            ))}
        <li className="mt-1 flex h-11 items-center justify-between rounded-[12px] bg-surface-2 px-3">
          <span className="flex items-center gap-2 text-[0.88rem] font-semibold">
            <Power size={15} className="text-muted" aria-hidden /> {t("pet.autostart")}
          </span>
          <Switch on={autostart} label={t("pet.autostart")} onChange={onAutostart} />
        </li>
      </ul>
    </>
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

function MiniPet({ kind, classic }: { kind: PetKind; classic: string }) {
  const { pose } = usePetEngine({ agentStatus: "idle", effort: "low" });
  return <CloudyPet pose={pose} size={52} kind={kind} classic={classic} portrait />;
}

