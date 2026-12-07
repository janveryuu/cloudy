import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Bell, Bot, Check, Keyboard, LayoutGrid, Monitor, Moon, Palette, PanelTop, PawPrint, Power, Rocket, ShieldCheck, Sun, UserRound, Volume2 } from "lucide-react";
import { LivePet, usePetController } from "@cloudy/pet-rig";
import { AgentsView } from "../components/AgentsView";
import { ClassicPicker } from "../components/ClassicPicker";
import { RemindersView } from "../components/RemindersView";
import { PET_LABEL, useSettings, type HomeLook } from "../lib/settings";
import { useCompanions } from "./companions";
import { DesktopPicker, HueChooser, KindChooser, PetChooser, PetNameField } from "./pickers";
import { Segmented, ToggleRow } from "./ui";

const ALL_STEPS = [
  { id: "kind", label: "About you", icon: UserRound },
  { id: "look", label: "Pick a look", icon: Palette },
  { id: "pet", label: "Choose your pet", icon: PawPrint },
  { id: "companions", label: "Your desktop", icon: LayoutGrid },
  { id: "typing", label: "Typing reactions", icon: Keyboard },
  { id: "nudges", label: "Healthy reminders", icon: Bell },
  { id: "agents", label: "Connect agents", icon: Bot },
  { id: "launch", label: "Launch", icon: Rocket },
] as const;
type Step = (typeof ALL_STEPS)[number]["id"];

const isStep = (s: string): s is Step => ALL_STEPS.some((x) => x.id === s);

/** First-run setup inside Cloudy Home. Every step saves as you go, so quitting midway resumes here. */
export function Setup() {
  const [settings, set] = useSettings();
  const [, launch] = useCompanions();
  // Everyday users skip the agent step.
  const STEPS = ALL_STEPS.filter((s) => s.id !== "agents" || settings["user.kind"] !== "everyday");
  const raw = settings["onboarding.step"];
  const step: Step = isStep(raw) && STEPS.some((s) => s.id === raw) ? raw : "kind";
  const index = STEPS.findIndex((s) => s.id === step);
  const engine = usePetController({ agentStatus: "idle", effort: "medium" });
  const [finishing, setFinishing] = useState(false);

  useEffect(() => {
    engine.perform(step === "launch" ? "cheer" : "stretch");
  }, [step, engine]);

  const go = (s: Step) => set("onboarding.step", s);
  const canNext = step !== "kind" || settings["user.kind"] !== "";
  const next = () => go(STEPS[Math.min(STEPS.length - 1, index + 1)]!.id);
  const back = () => go(STEPS[Math.max(0, index - 1)]!.id);

  const finish = () => {
    if (finishing) return;
    setFinishing(true);
    if (!settings["pet.name"].trim()) set("pet.name", PET_LABEL[settings["pet.main"]].name);
    set("onboarded", "1");
    set("onboarding.step", "signin");
    launch(true);
  };

  return (
    <div className="grid h-full place-items-center overflow-y-auto py-2">
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="glass grid h-full max-h-[700px] w-full max-w-[1080px] grid-cols-[280px_1fr] overflow-hidden rounded-[28px]"
      >
        {/* Step rail */}
        <aside className="flex flex-col border-r border-[var(--glass-border)] p-6">
          <p className="text-[0.74rem] font-extrabold uppercase tracking-[0.18em] text-accent">Set up Cloudy</p>
          <p className="mt-1 text-[0.84rem] text-muted">
            Step {index + 1} of {STEPS.length} · change anything later
          </p>
          <div className="relative mx-auto my-3 grid h-[150px] w-[150px] place-items-center">
            <span className="absolute inset-5 rounded-full bg-accent-soft blur-2xl" aria-hidden />
            <div className="relative -my-4">
              <LivePet engine={engine} size={170} kind={settings["pet.main"]} classic={settings["pet.classic"]} />
            </div>
          </div>
          <ol className="flex flex-col gap-1">
            {STEPS.map((s, i) => {
              const done = i < index;
              const on = i === index;
              const Icon = s.icon;
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    disabled={i > index}
                    onClick={() => go(s.id)}
                    aria-current={on ? "step" : undefined}
                    className={`flex h-10 w-full items-center gap-3 rounded-[12px] px-3 text-left text-[0.86rem] font-semibold transition-colors ${
                      on ? "nav-active text-ink" : done ? "text-ink hover:bg-surface-2" : "text-muted"
                    } disabled:cursor-default`}
                  >
                    <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[0.72rem] ${done ? "btn-accent" : on ? "bg-accent-soft text-accent" : "bg-surface-2"}`}>
                      {done ? <Check size={13} strokeWidth={3} aria-hidden /> : <Icon size={13} aria-hidden />}
                    </span>
                    {s.label}
                  </button>
                </li>
              );
            })}
          </ol>
        </aside>

        {/* Step content */}
        <section className="flex min-h-0 flex-col">
          <div className="relative min-h-0 flex-1 overflow-y-auto px-10 pt-9">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={step}
                initial={{ opacity: 0, x: 22 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -16, transition: { duration: 0.12 } }}
                transition={{ type: "spring", stiffness: 420, damping: 38 }}
                className="pb-6"
              >
                {step === "kind" && (
                  <>
                    <StepTitle title="How will you use Cloudy?" body="We'll set things up to match. You can change this later in Settings." />
                    <div className="max-w-[640px]">
                      <KindChooser />
                    </div>
                  </>
                )}
                {step === "look" && (
                  <>
                    <StepTitle title="Pick your look" body="Real frosted glass over your wallpaper. Choose a colour and light or dark." />
                    <div className="max-w-[640px]">
                      <HueChooser />
                      <div className="mt-5 flex items-center gap-3">
                        <span className="text-[0.84rem] font-bold text-muted">Brightness</span>
                        <Segmented<HomeLook>
                          label="Brightness"
                          value={settings["home.look"]}
                          onChange={(l) => set("home.look", l)}
                          options={[
                            { id: "light", label: "Light", icon: <Sun size={15} aria-hidden /> },
                            { id: "dark", label: "Dark", icon: <Moon size={15} aria-hidden /> },
                            { id: "system", label: "Auto", icon: <Monitor size={15} aria-hidden /> },
                          ]}
                        />
                      </div>
                    </div>
                  </>
                )}
                {step === "pet" && (
                  <>
                    <StepTitle title="Who's keeping you company?" body="Each agent has its own pet. Classic works with or without agents and has five looks." />
                    <PetChooser onPick={() => engine.perform("cheer")} />
                    <p className="mb-2 mt-5 text-[0.8rem] font-bold text-muted">Classic looks</p>
                    <ClassicPicker size={40} />
                    <div className="mt-5 max-w-[360px]">
                      <PetNameField />
                    </div>
                  </>
                )}
                {step === "companions" && (
                  <>
                    <StepTitle title="What's on your desktop?" body="Pick how much of Cloudy lives on your screen. Switch any time in Settings." />
                    <DesktopPicker />
                  </>
                )}
                {step === "typing" && (
                  <>
                    <StepTitle title="Let your pet type along?" body="Your pet taps its paws while you type and rides along when you scroll." />
                    <p className="glass-card flex max-w-[560px] gap-3 p-4 text-[0.88rem] leading-snug">
                      <ShieldCheck size={20} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                      Cloudy only counts key presses. It never sees which keys, and nothing leaves your PC.
                    </p>
                    <div role="radiogroup" aria-label="Typing reactions" className="mt-5 grid max-w-[560px] grid-cols-2 gap-3">
                      <Choice on={settings["activity.enabled"] === "1"} onClick={() => set("activity.enabled", "1")} icon={<Keyboard size={20} />} title="Yes, type along" body="Recommended" />
                      <Choice on={settings["activity.enabled"] !== "1"} onClick={() => set("activity.enabled", "0")} icon={<PawPrint size={20} />} title="No thanks" body="Your pet still reacts to agents and pats" />
                    </div>
                  </>
                )}
                {step === "nudges" && (
                  <>
                    <StepTitle title="Healthy reminders" body="Short nudges to drink water, stretch and rest your eyes. They pause while you're away." />
                    <div className="max-w-[560px]">
                      <RemindersView />
                    </div>
                  </>
                )}
                {step === "agents" && (
                  <>
                    <StepTitle title="Connect your AI agents" body="Your pet shows when an agent is working, needs you, or is done. Skip this if you don't use agents." />
                    <div className="max-w-[600px]">
                      <AgentsView />
                    </div>
                  </>
                )}
                {step === "launch" && (
                  <>
                    <StepTitle title={`${settings["pet.name"] || "Cloudy"} is ready!`} body="Last few choices. After this, Cloudy runs on your desktop and starts with Windows; Home stays in the tray." />
                    <div className="glass-card max-w-[600px] divide-y divide-[var(--border)] px-5 py-1">
                      <ToggleRow icon={<Power size={18} />} title="Start with Windows" on={settings.autostart === "1"} onChange={(on) => set("autostart", on ? "1" : "0")} />
                      <ToggleRow icon={<Volume2 size={18} />} title="Sounds" body="Cheers, coins and reminder chimes." on={settings["sounds.enabled"] === "1"} onChange={(on) => set("sounds.enabled", on ? "1" : "0")} />
                    </div>
                    <p className="mt-4 flex max-w-[600px] items-center gap-2 text-[0.84rem] text-muted">
                      <PanelTop size={16} className="text-accent" aria-hidden />
                      Click your pet any time for the quick menu. The tray icon reopens Home.
                    </p>
                  </>
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          <footer className="flex items-center justify-between gap-3 border-t border-[var(--glass-border)] px-10 py-5">
            <div className="flex gap-1.5" aria-hidden>
              {STEPS.map((s, i) => (
                <span key={s.id} className={`h-1.5 rounded-full transition-all duration-300 ${i <= index ? "w-7" : "w-1.5 bg-surface-2"}`} style={i <= index ? { background: "var(--accent-grad)" } : undefined} />
              ))}
            </div>
            <div className="flex gap-2">
              {index > 0 && (
                <button type="button" onClick={back} className="btn-ghost h-11 rounded-[14px] px-5 text-[0.9rem] font-bold">
                  Back
                </button>
              )}
              {step === "launch" ? (
                <button type="button" disabled={finishing} onClick={finish} className="btn-accent flex h-11 items-center gap-2 rounded-[14px] px-6 text-[0.92rem] font-extrabold">
                  <Rocket size={17} aria-hidden /> Launch {settings["pet.name"] || "Cloudy"}
                </button>
              ) : (
                <button type="button" onClick={next} disabled={!canNext} title={canNext ? undefined : "Pick one to continue"} className="btn-accent h-11 rounded-[14px] px-7 text-[0.92rem] font-extrabold">
                  {step === "agents" ? "Continue" : "Next"}
                </button>
              )}
            </div>
          </footer>
        </section>
      </motion.div>
    </div>
  );
}

function StepTitle({ title, body }: { title: string; body: string }) {
  return (
    <div className="mb-6">
      <h1 className="text-[1.85rem] font-black leading-[1.1] tracking-[-0.025em]">{title}</h1>
      <p className="mt-1.5 max-w-[56ch] text-[0.95rem] leading-relaxed text-muted">{body}</p>
    </div>
  );
}

function Choice({ on, onClick, icon, title, body }: { on: boolean; onClick: () => void; icon: ReactNode; title: string; body: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={`glass-card glass-card-hover flex flex-col items-start gap-2 p-4 text-left ${on ? "!border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : ""}`}
    >
      <span className={`grid h-10 w-10 place-items-center rounded-[12px] ${on ? "btn-accent" : "bg-accent-soft text-accent"}`} aria-hidden>
        {icon}
      </span>
      <span className="text-[0.95rem] font-extrabold">{title}</span>
      <span className="text-[0.8rem] text-muted">{body}</span>
    </button>
  );
}

