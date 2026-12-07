import { useEffect, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { Bot, Cloud, Gamepad2, HeartPulse, LoaderCircle, LogIn, ShieldCheck } from "lucide-react";
import { LivePet, usePetController } from "@cloudy/pet-rig";
import { useAccount } from "../components/AccountSection";
import { useSettings, petName } from "../lib/settings";
import { Skeleton } from "./ui";

const errorText = (e: unknown) => (typeof e === "string" ? e : "Sign-in didn't finish. Please try again.");

/** First screen of Cloudy Home: sign in (optional) or continue on this PC only. */
export function SignIn({ onDone }: { onDone: () => void }) {
  const [settings] = useSettings();
  const account = useAccount();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const engine = usePetController({ agentStatus: "idle", effort: "medium" });

  // Signed in (now or already): move on to setup.
  useEffect(() => {
    if (account?.signedIn) {
      engine.perform("cheer");
      const t = window.setTimeout(onDone, 700);
      return () => window.clearTimeout(t);
    }
  }, [account?.signedIn, engine, onDone]);

  const providers = account?.configured
    ? (account.providers ?? ["github", "google"]).filter((p): p is "github" | "google" => p === "github" || p === "google")
    : [];

  const signIn = async (p: "github" | "google") => {
    if (busy) return;
    setBusy(p);
    setError(null);
    try {
      await invoke("account_sign_in", { provider: p });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid h-full place-items-center overflow-y-auto py-2">
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        className="glass grid w-full max-w-[980px] grid-cols-[1.1fr_1fr] overflow-hidden rounded-[28px]"
      >
        {/* Hero */}
        <div className="relative flex flex-col justify-between gap-6 p-10">
          <div>
            <p className="text-[0.76rem] font-extrabold uppercase tracking-[0.18em] text-accent">Welcome to Cloudy</p>
            <h1 className="mt-2 text-[2.5rem] font-black leading-[1.04] tracking-[-0.035em] text-balance">
              A tiny friend for long days at the desk.
            </h1>
            <p className="mt-3 max-w-[40ch] text-[0.98rem] leading-relaxed text-muted">
              Your pet lives on the taskbar, reacts to your AI agents, nudges you to drink water, and grows a farm while you work.
            </p>
          </div>
          <button
            type="button"
            onClick={() => engine.perform("cheer")}
            aria-label="Pat your pet"
            className="relative mx-auto grid h-[230px] w-[230px] place-items-center rounded-full"
          >
            <span className="absolute inset-6 rounded-full bg-accent-soft blur-2xl" aria-hidden />
            <span className="relative -my-6">
              <LivePet engine={engine} size={250} kind={settings["pet.main"]} title={petName(settings)} classic={settings["pet.classic"]} />
            </span>
          </button>
          <ul className="grid grid-cols-2 gap-2.5 text-[0.84rem] font-semibold">
            <Feature icon={<Bot size={16} />} text="Pets for Claude, Codex and Gemini" />
            <Feature icon={<HeartPulse size={16} />} text="Water, stretch and eye breaks" />
            <Feature icon={<Gamepad2 size={16} />} text="Levels, outfits and a farm" />
            <Feature icon={<ShieldCheck size={16} />} text="Counts, never your content" />
          </ul>
        </div>

        {/* Sign in */}
        <div className="flex flex-col justify-center border-l border-[var(--glass-border)] bg-surface p-10">
          <h2 className="text-[1.5rem] font-black tracking-[-0.02em]">Sign in</h2>
          <p className="mt-1.5 text-[0.9rem] leading-relaxed text-muted">
            Optional and free. Signing in keeps your level, coins, outfits, farm and settings in sync on every PC.
          </p>

          <div className="mt-6 flex flex-col gap-2.5">
            {!account ? (
              <>
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
              </>
            ) : providers.length > 0 ? (
              providers.map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={!!busy || account.signingIn}
                  onClick={() => void signIn(p)}
                  className="btn-ghost flex h-12 items-center justify-center gap-2.5 rounded-[14px] text-[0.93rem] font-extrabold disabled:cursor-wait"
                >
                  {busy === p || account.signingIn ? <LoaderCircle size={18} className="animate-spin" aria-hidden /> : <LogIn size={18} aria-hidden />}
                  {busy === p || account.signingIn ? "Finish in your browser…" : `Continue with ${p === "github" ? "GitHub" : "Google"}`}
                </button>
              ))
            ) : (
              <p className="flex gap-2.5 rounded-[14px] bg-surface-2 p-3.5 text-[0.84rem] leading-snug text-muted">
                <Cloud size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                Cloud sync isn't available in this build yet. Everything works on this PC, and you can sign in later from Account.
              </p>
            )}
            {error && (
              <p role="alert" className="text-[0.82rem] font-semibold text-accent">
                {error}
              </p>
            )}
          </div>

          <div className="my-6 flex items-center gap-3 text-[0.76rem] font-bold uppercase tracking-[0.14em] text-muted">
            <span className="h-px flex-1 bg-[var(--border)]" /> or <span className="h-px flex-1 bg-[var(--border)]" />
          </div>

          <button type="button" onClick={onDone} className="btn-accent h-12 rounded-[14px] text-[0.95rem] font-extrabold">
            Continue without an account
          </button>
          <p className="mt-4 flex gap-2 text-[0.78rem] leading-snug text-muted">
            <ShieldCheck size={15} className="mt-0.5 shrink-0 text-accent" aria-hidden />
            Notes, clipboard and agent activity always stay on this PC. Cloudy never reads your prompts, code or keystrokes.
          </p>
        </div>
      </motion.div>
    </div>
  );
}

function Feature({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <li className="glass-card flex items-center gap-2.5 !rounded-[14px] px-3 py-2.5">
      <span className="text-accent" aria-hidden>
        {icon}
      </span>
      {text}
    </li>
  );
}
