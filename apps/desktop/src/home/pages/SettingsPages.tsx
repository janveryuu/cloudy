import { Check, Code2, Home as HomeIcon, Monitor, Moon, Power, Sun, Volume2, LogOut } from "lucide-react";
import { readLevel as magnifyLevel } from "../../dock/magnify";
import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { useTheme } from "../../lib/theme";
import { AutoPairPicker, ThemeGrid } from "../../components/ThemePicker";
import { LANGS, useT } from "../../lib/i18n";
import { useSettings, type HomeLook } from "../../lib/settings";
import { DesktopPicker, HueChooser, useDesktopSetup } from "../pickers";
import { Card, CardTitle, PageHeader, Segmented, ToggleRow } from "../ui";
import { DOCK_THEMES } from "../../dock/themes";
import { DockPreview } from "../../windows/MenuWindow";
import { ISLAND_EXTRAS, ISLAND_MATERIALS, ISLAND_SKINS, resolveLook, skinVars } from "../../island/skins";
import type { IslandColor } from "../../lib/settings";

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
      <PageHeader eyebrow="Appearance" title="Make Cloudy yours" body="Cloudy Home is real frosted glass over your desktop, in Sakura or Azure, light or dark. The pet menu has its own themes." />
      <div className="flex flex-col gap-4">
        <Card labelledBy="hue-h">
          <CardTitle id="hue-h">Theme</CardTitle>
          <HueChooser />
        </Card>
        <Card labelledBy="look-h">
          <CardTitle id="look-h">Light or dark</CardTitle>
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

        <IslandCard />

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

/** Island colour and material, previewed live. */
function IslandCard() {
  const [settings, set] = useSettings();
  const material = settings["island.material"];
  const colors: { id: IslandColor; label: string }[] = [{ id: "auto", label: "Auto" }, { id: "dock", label: "Match dock" }, ...ISLAND_SKINS.map((s) => ({ id: s.id, label: s.label }))];
  const dark = typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
  return (
    <Card labelledBy="island-h">
      <CardTitle id="island-h">Island</CardTitle>
      <p className="-mt-1 mb-3 text-[0.8rem] text-muted">The notch at the top of your screen. Glass shows your desktop live, frosted. Right-click the island to change its look there too.</p>
      <Segmented
        label="Island material"
        value={material}
        onChange={(m) => set("island.material", m)}
        options={ISLAND_MATERIALS.map((m) => ({ id: m.id, label: m.label }))}
      />
      <div role="radiogroup" aria-label="Island colour" className="mt-3 grid grid-cols-2 gap-2 @2xl:grid-cols-8">
        {colors.map((c) => {
          const on = settings["island.color"] === c.id;
          const { skin, material: look } = resolveLook(c.id, material, dark, settings["dock.theme"]);
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => set("island.color", c.id)}
              className={`glass-card glass-card-hover flex flex-col gap-2 !rounded-[14px] p-2 text-start ${on ? "!border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : ""}`}
            >
              <span aria-hidden className="grid h-14 place-items-start justify-center overflow-hidden rounded-[10px] bg-[linear-gradient(135deg,#7aa7ff,#c7a2ff_55%,#ffc7a8)]">
                <span
                  className="mt-0 flex h-5 w-[84px] items-center gap-1.5 rounded-b-[10px] px-2 shadow-[inset_0_0_0_1px_var(--island-ring)]"
                  style={{ ...skinVars(skin, look), background: "var(--island-sheen), var(--island)", backdropFilter: look === "glass" ? "blur(6px)" : undefined }}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: skin.accent }} />
                  <span className="h-1 flex-1 rounded-full opacity-70" style={{ background: skin.text }} />
                </span>
              </span>
              <span className="flex items-center gap-1 text-[0.78rem] font-semibold">
                {c.label}
                {on && <Check size={13} className="ms-auto text-accent" aria-hidden />}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-4 flex flex-col gap-1">
        {ISLAND_EXTRAS.map((x) => (
          <ToggleRow key={x.key} title={x.title} body={x.body} on={settings[x.key] === "1"} onChange={(on) => set(x.key, on ? "1" : "0")} />
        ))}
      </div>
    </Card>
  );
}


/** Dock settings, mirrored from the pet menu (same keys, live in both). */
function DockCard() {
  const [settings, set] = useSettings();
  const [desktop, choose] = useDesktopSetup();
  const t = useT();
  const on = desktop === "all";
  const flip = (k: "dock.autohide" | "dock.winkey" | "dock.genie" | "dock.bulge") => (v: boolean) => set(k, v ? "1" : "0");
  return (
    <Card labelledBy="dock-h">
      <CardTitle id="dock-h">Dock</CardTitle>
      <ToggleRow
        title={t("dock.use")}
        body={t("dock.useNote", { keys: "Ctrl + Alt + Shift + R" })}
        on={on}
        onChange={(v) => choose(v ? "all" : settings["app.mode"] === "island" ? "island" : "both")}
      />
      {on && (
        <div className="mt-2 border-t border-[var(--border)] pt-4">
          <p className="mb-2 text-[0.8rem] font-bold text-muted">{t("dock.themeCount", { n: DOCK_THEMES.length - 1 })}</p>
          <div role="radiogroup" aria-label="Dock theme" className="grid grid-cols-2 gap-2 @2xl:grid-cols-5">
            {DOCK_THEMES.map((d) => {
              const active = (settings["dock.theme"] || "oat") === d.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => set("dock.theme", d.id)}
                  className={`glass-card glass-card-hover flex flex-col gap-1.5 !rounded-[14px] p-2 text-start ${active ? "!border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : ""}`}
                >
                  <DockPreview fill={d.fill} well={d.well} text={d.text} glass={d.id === "glass"} />
                  <span className="flex items-center gap-1 text-[0.78rem] font-semibold">
                    {d.label}
                    {active && <Check size={13} className="ms-auto text-accent" aria-hidden />}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-3 divide-y divide-[var(--border)]">
            <ToggleRow title={t("dock.autohide")} body={t("dock.autohideNote")} on={settings["dock.autohide"] === "1"} onChange={flip("dock.autohide")} />
            <ToggleRow title={t("dock.winkey")} body={t("dock.winkeyNote")} on={settings["dock.winkey"] !== "0"} onChange={flip("dock.winkey")} />
            <div className="flex items-center gap-3 py-3">
              <p className="min-w-0 flex-1 text-[0.93rem] font-bold">{t("dock.layout")}</p>
              <Segmented
                size="sm"
                label={t("dock.layout")}
                value={settings["dock.layout"] === "mac" ? "mac" : "bar"}
                onChange={(m) => set("dock.layout", m)}
                options={[
                  { id: "bar", label: t("dock.layoutBar") },
                  { id: "mac", label: t("dock.layoutMac") },
                ]}
              />
            </div>
            <div className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-[0.93rem] font-bold">{t("dock.magnify")}</p>
                <p className="text-[0.82rem] text-[var(--muted)]">{t("dock.magnifyNote")}</p>
              </div>
              <Segmented
                size="sm"
                label={t("dock.magnify")}
                value={magnifyLevel(settings["dock.magnify"])}
                onChange={(m) => set("dock.magnify", m === "off" ? "0" : m)}
                options={[
                  { id: "off", label: t("dock.magOff") },
                  { id: "subtle", label: t("dock.magSubtle") },
                  { id: "normal", label: t("dock.magNormal") },
                  { id: "large", label: t("dock.magLarge") },
                ]}
              />
            </div>
            <ToggleRow title={t("dock.genie")} body={t("dock.genieNote")} on={settings["dock.genie"] !== "0"} onChange={flip("dock.genie")} />
            <ToggleRow title={t("dock.bulge")} body={t("dock.bulgeNote")} on={settings["dock.bulge"] !== "0"} onChange={flip("dock.bulge")} />
            <div className="flex items-center gap-3 py-3">
              <p className="min-w-0 flex-1 text-[0.93rem] font-bold">{t("dock.position")}</p>
              <Segmented
                size="sm"
                label={t("dock.position")}
                value={settings["dock.position"] === "left" || settings["dock.position"] === "right" ? settings["dock.position"] : "bottom"}
                onChange={(m) => set("dock.position", m)}
                options={[
                  { id: "left", label: t("dock.posLeft") },
                  { id: "bottom", label: t("dock.posBottom") },
                  { id: "right", label: t("dock.posRight") },
                ]}
              />
            </div>
            <div className="flex items-center gap-3 py-3">
              <p className="min-w-0 flex-1 text-[0.93rem] font-bold">{t("dock.showOn")}</p>
              <Segmented
                size="sm"
                label={t("dock.showOn")}
                value={settings["dock.monitors"] === "primary" ? "primary" : "all"}
                onChange={(m) => set("dock.monitors", m)}
                options={[
                  { id: "all", label: t("dock.allScreens") },
                  { id: "primary", label: t("dock.mainScreen") },
                ]}
              />
            </div>
          </div>
          <p className="mt-1 text-[0.78rem] text-muted">{t("dock.tip")}</p>
        </div>
      )}
    </Card>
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
          <DesktopPicker withIsland />
        </Card>

        <DockCard />

        <Card labelledBy="kind-h">
          <CardTitle id="kind-h">How you use Cloudy</CardTitle>
          <div className="flex flex-wrap items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-[13px] bg-accent-soft text-accent" aria-hidden>
              <Code2 size={18} />
            </span>
            <p className="min-w-0 flex-1 text-[0.84rem] text-muted">Developers see agent status on the island and in the menu. Everyday keeps the focus on music, clock and breaks.</p>
            <Segmented
              label="How you use Cloudy"
              value={settings["user.kind"] || "dev"}
              onChange={(k) => set("user.kind", k)}
              options={[
                { id: "dev", label: "Developer" },
                { id: "everyday", label: "Everyday" },
              ]}
            />
          </div>
        </Card>

        <Card labelledBy="start-h">
          <CardTitle id="start-h">Startup</CardTitle>
          <div className="divide-y divide-[var(--border)]">
            <ToggleRow
              icon={<HomeIcon size={18} />}
              title="Open Cloudy Home on launch"
              body="Off (recommended): your pet, island and dock appear right away. Reopen Home from the tray icon or the pet menu."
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
