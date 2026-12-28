import type { ReactNode } from "react";
import { CupSoda, Feather, Gauge, Keyboard, PartyPopper, StretchHorizontal } from "lucide-react";
import { LivePet, usePetController } from "@cloudy/pet-rig";
import { ClassicPicker } from "../../components/ClassicPicker";
import { useSettings, petName } from "../../lib/settings";
import { useShop } from "../../lib/shop";
import { PetChooser, PetNameField } from "../pickers";
import { Card, CardTitle, PageHeader, Segmented, ToggleRow } from "../ui";

export function PetPage() {
  const [settings, set] = useSettings();
  const shop = useShop();
  const engine = usePetController({ agentStatus: "idle", effort: "medium" });
  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader eyebrow="Your pet" title="Pick, name and tune your pet" body="Changes apply live on the desktop and are saved for next time." />
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 flex flex-col gap-4 @3xl:col-span-8">
          <Card labelledBy="choose-h">
            <CardTitle id="choose-h">Main pet</CardTitle>
            <PetChooser onPick={() => engine.perform("cheer")} />
            <p className="mb-2 mt-5 text-[0.8rem] font-bold text-muted">Classic looks</p>
            <ClassicPicker size={40} />
          </Card>
          <Card labelledBy="behave-h">
            <CardTitle id="behave-h">Behaviour</CardTitle>
            <div className="divide-y divide-[var(--border)]">
              <ToggleRow
                icon={<Keyboard size={18} />}
                title="Type along"
                body="Your pet taps while you type and rides when you scroll. Counts only, never which keys."
                on={settings["activity.enabled"] === "1"}
                onChange={(on) => set("activity.enabled", on ? "1" : "0")}
              />
              <ToggleRow
                icon={<Feather size={18} />}
                title="Light pet"
                body="Uses much less memory. Changes apply the next time Cloudy starts."
                on={settings["perf.native"] !== "0"}
                onChange={(on) => set("perf.native", on ? "1" : "0")}
              />
              <div className="flex flex-wrap items-center gap-3.5 py-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-accent-soft text-accent" aria-hidden>
                  <Gauge size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[0.93rem] font-bold">Animation</p>
                  <p className="mt-0.5 text-[0.8rem] leading-snug text-muted">Battery saver halves frame rates. Auto switches when you unplug.</p>
                </div>
                <Segmented
                  label="Animation"
                  value={(settings["perf.mode"] || "auto") as "auto" | "smooth" | "saver"}
                  onChange={(m) => set("perf.mode", m)}
                  options={[
                    { id: "auto", label: "Auto" },
                    { id: "smooth", label: "Smooth" },
                    { id: "saver", label: "Battery saver" },
                  ]}
                />
              </div>
            </div>
          </Card>
        </div>

        <Card className="col-span-12 flex flex-col items-center @3xl:col-span-4" labelledBy="preview-h">
          <h2 id="preview-h" className="sr-only">
            Preview
          </h2>
          <div className="relative grid h-[260px] w-full place-items-center">
            <span className="absolute inset-10 rounded-full bg-accent-soft blur-3xl" aria-hidden />
            <div className="relative -my-8">
              <LivePet engine={engine} size={196} kind={settings["pet.main"]} title={petName(settings)} classic={settings["pet.classic"]} equipped={shop.equipped} />
            </div>
          </div>
          <div className="mt-2 grid w-full grid-cols-3 gap-2">
            <Act icon={<PartyPopper size={17} />} label="Cheer" onClick={() => engine.perform("cheer")} />
            <Act icon={<CupSoda size={17} />} label="Drink" onClick={() => engine.perform("drink")} />
            <Act icon={<StretchHorizontal size={17} />} label="Stretch" onClick={() => engine.perform("stretch")} />
          </div>
          <div className="mt-5 w-full">
            <PetNameField />
          </div>
        </Card>
      </div>
    </div>
  );
}

function Act({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="btn-ghost flex h-11 flex-col items-center justify-center gap-0.5 rounded-[12px] text-[0.72rem] font-bold">
      <span className="text-accent" aria-hidden>
        {icon}
      </span>
      {label}
    </button>
  );
}
