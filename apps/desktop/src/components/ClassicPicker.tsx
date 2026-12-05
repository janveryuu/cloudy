import { CLASSIC_LOOKS, CloudyPet, PetEngine, type ClassicLook } from "@cloudy/pet-rig";
import { useT } from "../lib/i18n";
import { PET_LABEL, useSettings } from "../lib/settings";

const STILL = new PetEngine().tick(0);

/**
 * Choose the Classic pet's look. Picking one also makes Classic the main pet,
 * and the choice applies live in every window and is saved for next launch.
 */
export function ClassicPicker({ size = 34 }: { size?: number }) {
  const [settings, set] = useSettings();
  const t = useT();
  const current = settings["pet.classic"];
  const active = settings["pet.main"] === "mochi";
  const pick = (look: ClassicLook) => {
    if (!active) {
      set("pet.main", "mochi");
      set("pet.name", PET_LABEL.mochi.name);
    }
    set("pet.classic", look);
  };
  return (
    <div role="radiogroup" aria-label={t("pet.classic")} className="grid grid-cols-5 gap-1">
      {CLASSIC_LOOKS.map((look) => {
        const on = current === look;
        return (
          <button
            key={look}
            type="button"
            role="radio"
            aria-checked={on}
            title={t(`look.${look}`)}
            onClick={() => pick(look)}
            className={`flex flex-col items-center gap-0.5 rounded-[10px] border px-0.5 py-1.5 transition-[border-color,background-color,transform] duration-150 active:scale-[0.96] ${
              on && active ? "border-accent bg-accent-soft" : on ? "border-line bg-surface-2" : "border-transparent hover:bg-surface-2"
            }`}
          >
            <CloudyPet pose={STILL} size={size} portrait kind="mochi" classic={look} title={t(`look.${look}`)} />
            <span className="w-full truncate text-center text-[0.66rem] font-semibold leading-tight">{t(`look.${look}`)}</span>
          </button>
        );
      })}
    </div>
  );
}
