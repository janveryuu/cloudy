import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ArrowUpCircle, LoaderCircle } from "lucide-react";
import { isTauri } from "../lib/agents";
import { useT } from "../lib/i18n";

interface Available {
  version: string;
  notes: string | null;
}

/** Shows when a signed update is ready; installs only when the user asks. */
export function UpdateBanner() {
  const t = useT();
  const [available, setAvailable] = useState<Available | null>(null);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    void invoke<Available | null>("update_available").then(setAvailable).catch(() => undefined);
    const un = listen<Available>("update://available", ({ payload }) => setAvailable(payload));
    return () => {
      void un.then((f) => f());
    };
  }, []);

  if (!available) return null;

  const install = async () => {
    if (installing) return;
    setInstalling(true);
    setError(null);
    try {
      await invoke("update_install");
    } catch (e) {
      setError(typeof e === "string" ? e : t("update.failed"));
      setInstalling(false);
    }
  };

  return (
    <div className="mx-2 mt-2.5 rounded-[12px] bg-accent-soft px-3 py-2.5">
      <div className="flex items-center gap-2.5">
        <ArrowUpCircle size={18} className="shrink-0 text-accent" aria-hidden />
        <p className="min-w-0 flex-1 text-[0.8rem] font-semibold">{t("update.ready", { version: available.version })}</p>
        <button
          type="button"
          disabled={installing}
          onClick={() => void install()}
          className="flex h-7 items-center gap-1.5 rounded-full bg-accent px-3 text-[0.74rem] font-bold text-on-accent active:scale-95 disabled:opacity-70"
        >
          {installing && <LoaderCircle size={12} className="animate-spin" aria-hidden />}
          {installing ? t("update.installing") : t("update.install")}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1.5 text-[0.72rem] leading-snug">
          {error}
        </p>
      )}
    </div>
  );
}
