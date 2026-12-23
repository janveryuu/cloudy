import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, ChevronLeft } from "lucide-react";
import { CloudyPet, PetEngine, type PetKind } from "@cloudy/pet-rig";
import { useSettings, petName } from "../lib/settings";
import { AgentsView, Switch } from "../components/AgentsView";
import { useGame } from "../lib/game";
import { Hero } from "../menu/Hero";
import { MenuHome, type MenuView } from "../menu/MenuHome";
import { AUTO_THEME, themeMeta, useTheme, useAutoPair, type ThemeChoice, type ThemeId } from "../lib/theme";
import { isTauri } from "../lib/agents";
import { ThemeGrid } from "../components/ThemePicker";
import { ClassicPicker } from "../components/ClassicPicker";
import { RemindersView } from "../components/RemindersView";
import { isHeldOpen } from "../lib/menuHold";
import { LANGS, useT, type StringKey } from "../lib/i18n";
import { DOCK_THEMES, MATTE_COUNT } from "../dock/themes";

type View = "home" | MenuView;

const VIEW_TITLE: Record<Exclude<View, "home">, StringKey> = {
  theme: "menu.theme",
  reminders: "menu.reminders",
  agents: "menu.agents",
  pet: "menu.pet",
  lang: "lang.label",
  dock: "menu.dock",
};

/** Static idle pose for the avatar tile. */
const AVATAR_POSE = new PetEngine().tick(0);

export function MenuWindow() {
  const [theme, setTheme, resolved] = useTheme();
  useAcrylic(resolved);
  const game = useGame();
  const [view, setView] = useState<View>("home");
  const t = useT();

  // Close when the user clicks anywhere else.
  useEffect(() => {
    const un = getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (!focused && !isHeldOpen()) {
        void getCurrentWindow().hide();
        setView("home");
      }
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void getCurrentWindow().hide();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      void un.then((f) => f());
    };
  }, []);

  return (
    <div className="menu-frame h-full w-full p-2">
      <div className="theme-panel flex h-full flex-col overflow-hidden rounded-[18px] text-ink">
        {view === "home" && <Hero game={game} />}
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <AnimatePresence initial={false} mode="popLayout">
            <motion.div
              key={view}
              className="absolute inset-0 overflow-y-auto px-2 pb-2"
              initial={{ opacity: 0, x: view === "home" ? -24 : 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: view === "home" ? 24 : -24, transition: { duration: 0.12 } }}
              transition={{ type: "spring", stiffness: 520, damping: 42 }}
            >
              {view !== "home" && (
                <button
                  type="button"
                  onClick={() => setView("home")}
                  className="sticky top-0 z-10 mb-1 mt-2 flex h-9 w-full items-center gap-1.5 rounded-[10px] px-2 text-[0.88rem] font-bold hover:bg-surface-2"
                >
                  <ChevronLeft size={17} aria-hidden />
                  {t(VIEW_TITLE[view])}
                </button>
              )}
              {view === "home" && <MenuHome game={game} go={setView} />}
              {view === "theme" && <ThemeView value={theme} onChange={setTheme} />}
              {view === "reminders" && <RemindersView />}
              {view === "agents" && <AgentsView />}
              {view === "pet" && <PetView />}
              {view === "lang" && <LangView />}
              {view === "dock" && <DockView />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ theme

/**
 * Glass themes ask the core for real Windows Acrylic behind this window.
 * `data-acrylic="on"` is only set once the core confirms the effect took, so
 * older Windows (or the browser preview) keep the painted aurora instead.
 */
function useAcrylic(resolved: ThemeId) {
  useEffect(() => {
    const meta = themeMeta(resolved);
    const root = document.documentElement;
    if (!isTauri()) {
      delete root.dataset.acrylic;
      return;
    }
    let live = true;
    invoke<boolean>("menu_set_glass", { on: !!meta.glass, dark: meta.mode === "dark" })
      .then((ok) => {
        if (!live) return;
        if (ok && meta.glass) root.dataset.acrylic = "on";
        else delete root.dataset.acrylic;
      })
      .catch(() => {
        if (live) delete root.dataset.acrylic;
      });
    return () => {
      live = false;
    };
  }, [resolved]);
}

function ThemeView({ value, onChange }: { value: ThemeChoice; onChange: (t: ThemeChoice) => void }) {
  const [pair] = useAutoPair();
  return (
    <div className="flex flex-col gap-2 px-1 pb-1">
      <ThemeGrid value={value} onChange={onChange} columns={2} compact previewHeight={58} />
      {value === "auto" && (
        <div className="flex items-center gap-2 rounded-[12px] bg-surface-2 px-3 py-2 text-[0.74rem] leading-snug">
          <span className="min-w-0 flex-1 text-muted">
            {AUTO_THEME.label}: {themeMeta(pair.light).label} by day, {themeMeta(pair.dark).label} by night.
          </span>
          <button
            type="button"
            onClick={() => void invoke("home_open", { section: "appearance" })}
            className="shrink-0 rounded-full px-2 py-1 font-bold text-accent hover:bg-surface"
          >
            Change
          </button>
        </div>
      )}
    </div>
  );
}


// ------------------------------------------------------------------- dock

function DockView() {
  const [settings, set] = useSettings();
  const t = useT();
  const on = settings["dock.enabled"] === "1";
  return (
    <div className="flex flex-col gap-1.5 px-1">
      <div className="rounded-[12px] bg-surface-2 px-3 py-2.5">
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-[0.86rem] font-semibold">{t("dock.use")}</p>
          <Switch on={on} label={t("dock.use")} onChange={(v) => set("dock.enabled", v ? "1" : "0")} />
        </div>
        <p className="mt-1 text-[0.72rem] leading-snug text-muted">
          {t("dock.useNote", { keys: "Ctrl + Alt + Shift + R" })}
        </p>
      </div>

      <p className="px-2 pt-1.5 text-[0.76rem] font-bold text-muted">{t("dock.themeCount", { n: MATTE_COUNT })}</p>
      <ul role="radiogroup" aria-label={t("dock.themeCount", { n: MATTE_COUNT })} className="grid grid-cols-2 gap-1.5">
        {DOCK_THEMES.map((t) => {
          const active = (settings["dock.theme"] || "oat") === t.id;
          return (
            <li key={t.id}>
              <button
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => set("dock.theme", t.id)}
                className={`flex w-full flex-col gap-1.5 rounded-[12px] p-2 text-start transition-[background-color,transform] active:scale-[0.98] ${active ? "bg-accent-soft" : "hover:bg-surface-2"}`}
              >
                <DockPreview fill={t.fill} well={t.well} text={t.text} glass={t.id === "glass"} />
                <span className="flex items-center gap-1 text-[0.76rem] font-semibold">
                  {t.label}
                  {active && <Check size={13} className="ms-auto text-accent" aria-hidden />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="mt-1 flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-[0.86rem] font-semibold">{t("dock.bulge")}</p>
          <p className="text-[0.72rem] leading-snug text-muted">{t("dock.bulgeNote")}</p>
        </div>
        <Switch on={settings["dock.bulge"] !== "0"} label={t("dock.bulge")} onChange={(v) => set("dock.bulge", v ? "1" : "0")} />
      </div>
      <div className="flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2.5">
        <p className="min-w-0 flex-1 text-[0.86rem] font-semibold">{t("dock.showOn")}</p>
        <div className="flex rounded-full bg-surface p-0.5 text-[0.74rem] font-bold" role="radiogroup" aria-label={t("dock.showOn")}>
          {(["all", "primary"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={(settings["dock.monitors"] || "all") === m}
              onClick={() => set("dock.monitors", m)}
              className={`h-7 rounded-full px-2.5 transition-colors ${(settings["dock.monitors"] || "all") === m ? "bg-accent text-on-accent" : "text-muted"}`}
            >
              {m === "all" ? t("dock.allScreens") : t("dock.mainScreen")}
            </button>
          ))}
        </div>
      </div>
      <DockSwitch label={t("dock.autohide")} note={t("dock.autohideNote")} on={settings["dock.autohide"] === "1"} onChange={(v) => set("dock.autohide", v ? "1" : "0")} />
      <DockSwitch label={t("dock.winkey")} note={t("dock.winkeyNote")} on={settings["dock.winkey"] !== "0"} onChange={(v) => set("dock.winkey", v ? "1" : "0")} />
      <DockSwitch label={t("dock.genie")} note={t("dock.genieNote")} on={settings["dock.genie"] !== "0"} onChange={(v) => set("dock.genie", v ? "1" : "0")} />
      <p className="px-2 pb-1 pt-0.5 text-[0.72rem] leading-snug text-muted">{t("dock.tip")}</p>
    </div>
  );
}

function DockSwitch({ label, note, on, onChange }: { label: string; note: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-[0.86rem] font-semibold">{label}</p>
        <p className="text-[0.72rem] leading-snug text-muted">{note}</p>
      </div>
      <Switch on={on} label={label} onChange={onChange} />
    </div>
  );
}

/** Tiny dock for the theme picker. */
export function DockPreview({ fill, well, text, glass }: { fill: string; well: string; text: string; glass: boolean }) {
  return (
    <span
      aria-hidden
      className="relative flex h-9 items-end justify-center overflow-hidden rounded-[9px] pb-1.5"
      style={{ background: "linear-gradient(160deg, #cfc4b2, #8e8170 60%, #5d5246)" }}
    >
      <span
        className="flex h-[18px] items-center gap-[3px] rounded-full px-[5px]"
        style={{
          background: glass ? "linear-gradient(180deg, rgb(255 255 255 / 0.55), rgb(255 255 255 / 0.22))" : fill,
          boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.45), 0 2px 6px -2px rgb(0 0 0 / 0.4)",
        }}
      >
        <span className="h-[10px] w-[14px] rounded-full" style={{ background: glass ? "rgb(255 255 255 / 0.35)" : well }} />
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="h-[9px] w-[9px] rounded-[3px]" style={{ background: text, opacity: 0.55 + i * 0.1 }} />
        ))}
        <span className="h-[10px] w-[22px] rounded-full" style={{ background: glass ? "rgb(255 255 255 / 0.35)" : well }} />
      </span>
    </span>
  );
}

// -------------------------------------------------------------------- pet

const KINDS: PetKind[] = ["cloudy", "puff", "nova", "mochi"];

function PetView() {
  const [settings, set] = useSettings();
  const t = useT();
  return (
    <div className="flex flex-col gap-1.5 px-1">
      <ul role="radiogroup" aria-label={t("pet.main")} className="flex flex-col gap-1">
        {KINDS.map((k) => (
          <li key={k}>
            <button
              type="button"
              role="radio"
              aria-checked={settings["pet.main"] === k}
              onClick={() => {
                set("pet.main", k);
              }}
              className={`flex h-12 w-full items-center gap-3 rounded-[10px] px-2.5 text-start transition-colors ${
                settings["pet.main"] === k ? "bg-accent-soft" : "hover:bg-surface-2"
              }`}
            >
              <CloudyPet pose={AVATAR_POSE} size={30} portrait kind={k} title={petName(settings, k)} classic={settings["pet.classic"]} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.88rem] font-bold">{petName(settings, k)}</span>
                <span className="block truncate text-[0.72rem] text-muted">{t(`blurb.${k}`)}</span>
              </span>
              {settings["pet.main"] === k && <Check size={15} className="text-accent" aria-hidden />}
            </button>
          </li>
        ))}
      </ul>
      <div className="px-1 pt-0.5">
        <p className="mb-1 px-1 text-[0.72rem] font-bold text-muted">{t("pet.classic")}</p>
        <ClassicPicker size={30} />
      </div>
      <div className="mt-1 flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-[0.86rem] font-semibold">{t("pet.typeAlong")}</p>
          <p className="text-[0.72rem] leading-snug text-muted">{t("pet.typeAlongNote")}</p>
        </div>
        <Switch
          on={settings["activity.enabled"] === "1"}
          label={t("pet.typeAlong")}
          onChange={(on) => set("activity.enabled", on ? "1" : "0")}
        />
      </div>
      <div className="flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2.5">
        <p className="min-w-0 flex-1 text-[0.86rem] font-semibold">{t("pet.autostart")}</p>
        <Switch on={settings.autostart === "1"} label={t("pet.autostart")} onChange={(on) => set("autostart", on ? "1" : "0")} />
      </div>
      <div className="rounded-[12px] bg-surface-2 px-3 py-2.5">
        <p className="text-[0.86rem] font-semibold">{t("perf.label")}</p>
        <div role="radiogroup" aria-label={t("perf.label")} className="mt-1.5 grid grid-cols-3 gap-1 rounded-[10px] bg-surface p-0.5">
          {(["auto", "smooth", "saver"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={(settings["perf.mode"] || "auto") === m}
              onClick={() => set("perf.mode", m)}
              className={`h-7 rounded-[8px] text-[0.72rem] font-bold transition-colors ${
                (settings["perf.mode"] || "auto") === m ? "bg-accent text-on-accent" : "text-muted hover:text-ink"
              }`}
            >
              {t(`perf.${m}`)}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-[0.7rem] leading-snug text-muted">{t("perf.note")}</p>
      </div>
    </div>
  );
}

// --------------------------------------------------------------- language

function LangView() {
  const [settings, set] = useSettings();
  const t = useT();
  const current = settings.lang || "auto";
  return (
    <ul role="radiogroup" aria-label={t("lang.label")} className="flex flex-col gap-1 px-1">
      {LANGS.map((l) => (
        <li key={l.id}>
          <button
            type="button"
            role="radio"
            aria-checked={current === l.id}
            onClick={() => set("lang", l.id)}
            className={`flex h-10 w-full items-center gap-3 rounded-[10px] px-2.5 text-[0.88rem] transition-colors ${
              current === l.id ? "bg-accent-soft font-bold" : "hover:bg-surface-2"
            }`}
          >
            {l.id === "auto" ? t("lang.auto") : l.label}
            {current === l.id && <Check size={15} className="ms-auto text-accent" aria-hidden />}
          </button>
        </li>
      ))}
    </ul>
  );
}
