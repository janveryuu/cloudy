import { useEffect } from "react";
import { motion } from "motion/react";
import { CloudyPet, usePetEngine } from "@cloudy/pet-rig";
import { useSettings } from "../lib/settings";
import { useTheme } from "../lib/theme";

/** Brief launch splash: the pet hops in and waves while windows warm up. */
export function SplashWindow() {
  useTheme();
  const [settings] = useSettings();
  const { pose, engine } = usePetEngine({ agentStatus: "idle", effort: "medium" });

  useEffect(() => {
    const t = window.setTimeout(() => engine.perform("cheer"), 250);
    return () => window.clearTimeout(t);
  }, [engine]);

  return (
    <div className="grid h-full w-full place-items-center p-3">
      <motion.div
        className="flex w-full flex-col items-center rounded-[22px] border border-line bg-surface px-6 pb-6 pt-4 text-ink shadow-[var(--shadow)]"
        initial={{ opacity: 0, scale: 0.92, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 380, damping: 28 }}
      >
        <CloudyPet pose={pose} size={180} kind={settings["pet.main"]} classic={settings["pet.classic"]} />
        <p className="mt-1 text-[1.5rem] font-black tracking-[-0.02em]">{settings["pet.name"] || "Cloudy"}</p>
        <div className="mt-3 h-1.5 w-36 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label="Starting up">
          <motion.div
            className="h-full rounded-full bg-accent"
            initial={{ width: "8%" }}
            animate={{ width: "100%" }}
            transition={{ duration: 1.4, ease: [0.4, 0, 0.2, 1] }}
          />
        </div>
      </motion.div>
    </div>
  );
}
