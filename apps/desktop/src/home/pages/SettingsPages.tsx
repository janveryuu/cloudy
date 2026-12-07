import { Check, Home as HomeIcon, Monitor, Moon, Power, Sun, Volume2, LogOut } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { useTheme } from "../../lib/theme";
import { AutoPairPicker, ThemeGrid } from "../../components/ThemePicker";
import { LANGS, useT } from "../../lib/i18n";
import { useSettings, type HomeLook } from "../../lib/settings";
import { ModePicker } from "../pickers";
import { Card, CardTitle, PageHeader, ToggleRow } from "../ui";

const LOOKS: { id: HomeLook; label: string; icon: typeof Sun }[] = [
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
  { id: "system", label: "Same as Windows", icon: Monitor },
];

export function AppearancePage() {
  const [settings, set] = useSettings();
  const [theme, setTheme] = useTheme();
  const t = useT();
  const lang = settings.lang || "auto";
  return (
    <div className="mx-auto max-w-[1080px]">
      <PageHeader eyebrow="Appearance" title="Make Cloudy yours" body="Home's sakura glass comes in light and dark. The pet menu has its own themes." />
      <div className="flex flex-col gap-4">
        <Card labelledBy="look-h">
          <CardTitle id="look-h">Cloudy Home</CardTitle>
          <div role="radiogroup" aria-label="Cloudy Home appearance" className="grid grid-cols-3 gap-3">
            {LOOKS.map((l) => {
              const on = settings["home.look"] === l.id;
              const Icon = l.icon;
              return (
                <button
                  key={l.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => set("home.look", l.id)}
                  className={`glass-card glass-card-hover flex flex-col gap-3 p-3.5 text-start ${on ? "!border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : ""}`}
                >
                  <LookSwatch look={l.id} />
                  <span className="flex items-center gap-2 text-[0.92rem] font-extrabold">
                    <Icon size={16} className="text-accent" aria-hidden /> {l.label}
                    {on && <Check size={15} className="ms-auto text-accent" aria-hidden />}
                  </span>
                </button>
              );
            })}
          </div>
        </Card>

        <Card labelledBy="menu-theme-h">
          <CardTitle id="menu-theme-h">Pet menu theme</CardTitle>
          <p className="-mt-1 mb-3 text-[0.8rem] text-muted">
            Colours for the pet menu, splash and agent cards. The glass themes let your desktop show through, blurred.
          </p>
          <ThemeGrid value={theme} onChange={setTheme} columns={4} previewHeight={78} cardClassName="glass-card !rounded-[16px]" label="Pet menu theme" />
          {theme === "auto" && (
            <div className="mt-4 border-t border-[var(--border)] pt-4">
              <AutoPairPicker />
            </div>
          )}
        </Card>

        <Card labelledBy="lang-h">
          <CardTitle id="lang-h">{t("lang.label")}</CardTitle>
          <div role="radiogroup" aria-label={t("lang.label")} className="flex flex-wrap gap-2">
            {LANGS.map((l) => {
              const on = lang === l.id;
              return (
                <button
                  key={l.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => set("lang", l.id)}
                  className={`h-10 rounded-[12px] px-4 text-[0.86rem] font-bold transition-colors ${on ? "btn-accent" : "btn-ghost"}`}
                >
                  {l.id === "auto" ? t("lang.auto") : l.label}
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-[0.78rem] text-muted">Language applies to the pet menu, island and dock. Cloudy Home is in English for now.</p>
        </Card>
      </div>
    </div>
  );
}

function LookSwatch({ look }: { look: HomeLook }) {
  const light = "linear-gradient(135deg,#fff4f7,#fbd9e6)";
  const dark = "linear-gradient(135deg,#2a1020,#1a0a15)";
  const pane = (bg: string, glass: string) => (
    <span className="relative block h-full flex-1 overflow-hidden" style={{ background: bg }}>
      <span className="absolute inset-y-2 left-2 w-[28%] rounded-[6px]" style={{ background: glass }} />
      <span className="absolute inset-y-2 left-[36%] right-2 rounded-[6px]" style={{ background: glass }} />
    </span>
  );
  return (
    <span className="flex h-20 w-full overflow-hidden rounded-[12px] border border-[var(--card-border)]" aria-hidden>
      {look !== "dark" && pane(light, "rgb(255 255 255 / 0.6)")}
      {look !== "light" && pane(dark, "rgb(255 190 214 / 0.12)")}
    </span>
  );
}

export function SettingsPage() {
  const [settings, set] = useSettings();
  const [confirmQuit, setConfirmQuit] = useState(false);
  return (
    <div className="mx-auto max-w-[1080px]">
      <PageHeader eyebrow="Settings" title="How Cloudy runs" body="Choose what appears on your desktop and how Cloudy starts." />
      <div className="flex flex-col gap-4">
        <Card labelledBy="mode-h">
          <CardTitle id="mode-h">On your desktop</CardTitle>
          <ModePicker value={settings["app.mode"]} onChange={(m) => set("app.mode", m)} />
        </Card>

        <Card labelledBy="start-h">
          <CardTitle id="start-h">Startup</CardTitle>
          <div className="divide-y divide-[var(--border)]">
            <ToggleRow
              icon={<HomeIcon size={18} />}
              title="Open Cloudy Home on launch"
              body="Off: your pet appears right away. Reopen Home from the tray icon or the pet menu."
              on={settings["home.onLaunch"] === "1"}
              onChange={(on) => set("home.onLaunch", on ? "1" : "0")}
            />
            <ToggleRow icon={<Power size={18} />} title="Start with Windows" body="Cloudy starts quietly when you sign in to Windows." on={settings.autostart === "1"} onChange={(on) => set("autostart", on ? "1" : "0")} />
            <ToggleRow icon={<Volume2 size={18} />} title="Sounds" body="Cheers, coins and reminder chimes." on={settings["sounds.enabled"] === "1"} onChange={(on) => set("sounds.enabled", on ? "1" : "0")} />
          </div>
        </Card>

        <Card labelledBy="quit-h">
          <CardTitle id="quit-h">Quit</CardTitle>
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 text-[0.86rem] text-muted">Closes the pet, the island and Home. Reminders and agent updates stop until you open Cloudy again.</p>
            {confirmQuit ? (
              <span className="flex gap-2">
                <button type="button" onClick={() => setConfirmQuit(false)} className="btn-ghost h-10 rounded-[12px] px-4 text-[0.86rem] font-bold">
                  Keep running
                </button>
                <button type="button" onClick={() => void invoke("app_quit")} className="btn-accent h-10 rounded-[12px] px-4 text-[0.86rem] font-extrabold">
                  Quit now
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => setConfirmQuit(true)} className="btn-ghost flex h-10 items-center gap-2 rounded-[12px] px-4 text-[0.86rem] font-bold">
                <LogOut size={16} aria-hidden /> Quit Cloudy
              </button>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
