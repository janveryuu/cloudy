import { motion } from "motion/react";
import { Check, EyeOff, LogOut, PanelTopClose, Settings2 } from "lucide-react";
import type { useSettings, IslandColor, IslandMaterial } from "../lib/settings";
import { dockTheme } from "../dock/themes";
import { ISLAND_EXTRAS, ISLAND_MATERIALS, ISLAND_SKINS } from "./skins";

type Settings = ReturnType<typeof useSettings>[0];
type SetSetting = ReturnType<typeof useSettings>[1];

interface Props {
  settings: Settings;
  set: SetSetting;
  floating: boolean;
  onHide: () => void;
  onDock: () => void;
  onAllSettings: () => void;
  onQuit: () => void;
}

/**
 * The island's own settings, as its last page (scroll to the end, or
 * right-click the island): colour, finish, extras and quick actions.
 */
export function SettingsPage({ settings, set, floating, onHide, onDock, onAllSettings, onQuit }: Props) {
  const color = settings["island.color"];
  const material = settings["island.material"];
  const dockFill = dockTheme(settings["dock.theme"]).fill;
  const swatches: { id: IslandColor; label: string; fill: string }[] = [
    { id: "auto", label: "Auto", fill: "linear-gradient(135deg, #050506 0 50%, #f6f6f4 50% 100%)" },
    { id: "dock", label: "Match the dock", fill: dockFill },
    ...ISLAND_SKINS.map((s) => ({ id: s.id, label: s.label, fill: s.base })),
  ];
  const current = swatches.find((s) => s.id === color)?.label ?? "Onyx";

  return (
    <div data-scroll data-no-drag className="island-scroll -mx-2 h-full overflow-y-auto overscroll-contain px-2 pb-2">
      <div className="flex items-baseline gap-2 pb-2">
        <p className="text-[0.86rem] font-bold">Island</p>
        <p className="ms-auto truncate text-[0.72rem] text-[var(--island-muted)]">
          {current} · {ISLAND_MATERIALS.find((m) => m.id === material)?.label ?? "Satin"}
        </p>
      </div>

      <div role="radiogroup" aria-label="Island colour" className="grid grid-cols-8 gap-x-2 gap-y-2 pb-3">
        {swatches.map((s) => {
          const on = s.id === color;
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={s.label}
              title={s.id === "auto" ? "Auto: follows light or dark mode" : s.label}
              onClick={() => set("island.color", s.id)}
              className="relative mx-auto grid h-7 w-7 place-items-center rounded-full outline-none transition-transform duration-150 hover:scale-110 active:scale-95 focus-visible:shadow-[0_0_0_2px_var(--island-accent)]"
              style={{
                background: s.fill,
                boxShadow: on ? "0 0 0 2px var(--island), 0 0 0 4px var(--island-accent)" : "inset 0 0 0 1px rgb(128 128 128 / 0.35)",
              }}
            >
              {on && <Check size={13} strokeWidth={3} className="text-white mix-blend-difference" aria-hidden />}
              {s.id === "dock" && !on && <span className="absolute bottom-[5px] h-[3px] w-3 rounded-full bg-white/80 mix-blend-difference" aria-hidden />}
            </button>
          );
        })}
      </div>

      <p className="pb-1 text-[0.7rem] font-semibold text-[var(--island-muted)]">Finish</p>
      <div role="radiogroup" aria-label="Finish" className="relative mb-3 flex rounded-[10px] bg-fg/[0.08] p-[3px]">
        {ISLAND_MATERIALS.map((m) => {
          const on = m.id === material;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={on}
              title={m.note}
              onClick={() => set("island.material", m.id as IslandMaterial)}
              className={`relative h-7 flex-1 rounded-[8px] text-[0.74rem] font-semibold outline-none transition-colors focus-visible:shadow-[0_0_0_2px_var(--island-accent)] ${on ? "text-[var(--island-text)]" : "text-[var(--island-muted)] hover:text-[var(--island-text)]"}`}
            >
              {on && <motion.span layoutId="island-finish" className="absolute inset-0 rounded-[8px] bg-fg/[0.14] shadow-[0_1px_2px_rgb(0_0_0/0.2)]" transition={{ type: "spring", stiffness: 520, damping: 38 }} />}
              <span className="relative">{m.label}</span>
            </button>
          );
        })}
      </div>

      <p className="pb-1 text-[0.7rem] font-semibold text-[var(--island-muted)]">Show in the island</p>
      <div className="grid grid-cols-2 gap-1.5 pb-3">
        {ISLAND_EXTRAS.map((x) => {
          const on = settings[x.key] === "1";
          return (
            <button
              key={x.key}
              type="button"
              role="switch"
              aria-checked={on}
              title={x.body}
              onClick={() => set(x.key, on ? "0" : "1")}
              className="flex h-8 items-center gap-2 rounded-[10px] bg-fg/[0.06] px-2.5 text-start text-[0.74rem] font-semibold outline-none transition-colors hover:bg-fg/[0.1] focus-visible:shadow-[0_0_0_2px_var(--island-accent)]"
            >
              <span className="min-w-0 flex-1 truncate">{x.short}</span>
              <span className={`relative h-[16px] w-[28px] shrink-0 rounded-full transition-colors duration-200 ${on ? "bg-[var(--island-accent)]" : "bg-fg/20"}`} aria-hidden>
                <span className={`absolute top-[2px] h-3 w-3 rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.35)] transition-transform duration-200 ${on ? "translate-x-[14px]" : "translate-x-[2px]"}`} />
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-1.5">
        <Action icon={<EyeOff size={13} aria-hidden />} label="Hide for now" onClick={onHide} />
        {floating && <Action icon={<PanelTopClose size={13} aria-hidden />} label="Back to the notch" onClick={onDock} />}
        <Action icon={<Settings2 size={13} aria-hidden />} label="All settings" onClick={onAllSettings} />
        <Action icon={<LogOut size={13} aria-hidden />} label="Quit Cloudy" onClick={onQuit} danger />
      </div>
    </div>
  );
}

function Action({ icon, label, onClick, danger }: { icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-7 items-center gap-1.5 rounded-full px-3 text-[0.72rem] font-semibold outline-none transition-[background-color,transform] active:scale-95 focus-visible:shadow-[0_0_0_2px_var(--island-accent)] ${
        danger ? "text-[#ff6b6b] hover:bg-[#ff3b30]/15" : "bg-fg/[0.06] hover:bg-fg/[0.12]"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}
