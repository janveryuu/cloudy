# Cloudy Dock: implementation plan

Status: **approved 2026-12-06**: replace taskbar, hardened (D0–D9, D0–D5 first), animated pet start button, Win-key takeover on.
Reference: Lucent promo video (32 s, 1024×576), analysed frame by frame on 2026-12-06.

---

## 1. What the video shows (feature inventory)

| t (s) | Segment | What actually happens |
|---|---|---|
| 0–2 | Intro | App tile (matte square, rounded 22%, a frosted "capsule" glyph) morphs from old logo; tile colour cross-fades. |
| 2–7 | **9 matte themes. Synced icons everywhere.** | Theme swatch label changes (Beige → Cobalt Blue → Deep Teal → Rose Pink …). Dock **and** the tray-overflow popover recolour together. Seen colours: Beige, Graphite/Black, Cobalt, Purple, Deep Teal, White, Rose Pink, Orange, Lagoon/cyan (at 26 s). Switching is a full-screen blur-dissolve transition. |
| 7–11 | **Stretch the Start button. The capsule stays centered.** | Hovering the right edge of the start slot shows a ↔ cursor. Dragging widens the slot; the capsule glyph stays centred in it; the whole dock re-centres. While dragging, the dock's top edge **bulges** upward around the cursor. |
| 11–13 | **Use any GIF or image as your Start button.** | Right-click start → menu with **Fill / Whole image**. Picked image (cherry-blossom photo) fills the stretched slot as a wide banner. |
| 13–16 | **Liquid glass bulge. Every mode, every monitor.** | Dock is clear glass: wallpaper visible through it, refracted. A smooth raised **bump on the top edge follows the cursor** horizontally, with lens refraction under it. Works in every theme and on each monitor. |
| 16–18 | **Detach and move the music player anywhere.** | Music pill is dragged out of the dock → becomes a floating mini-player (art, title, artist, prev/play/next). Dock slot collapses smoothly. Mini-player tints from album art (orange for "Golden Hour Drive", blue for "Blue Static"). |
| 18–21 | **Zero flicker. Stable widgets. Smooth Genie.** | Window minimise uses a **genie warp** into its dock icon, restore warps back out. Numbers (CPU %, clock) never jump width. Tooltip label above hovered icon. |
| 21–23 | **Win key: Lucent first, Windows second.** | 1st Win press opens the app's own menu; 2nd press (while open) opens Windows Start. Menu: search, Pinned grid with labels, quick toggles (Wi-Fi, Bluetooth, Clear mode, Music ambience, Do not disturb, Bulge effect, Visible in captures, Windows settings), account row + power. |
| 23–24 | **14 languages with full Arabic RTL.** | Whole dock and menu mirror for RTL. |
| 24–26 | Settings window / community toast | Settings shown briefly (blurred). |
| 19 (README) | Hidden details | Ctrl+Alt+Shift+R restores the Windows taskbar at any time; right-click dock → "Restore and quit"; Auto-hide (hides when cursor leaves, returns at bottom edge of **any** screen); update check via GitHub Releases; no telemetry; start button right-click → image/GIF as **square icon or wide banner**. |

### Dock anatomy (left → right, from 4× crops)
1. Start slot (inset well) with capsule glyph.
2. Pinned + running app icons (≈28 px in a 48 px bar), small running dot under running apps.
3. Divider.
4. Search field "Search or open" (inset well, magnifier).
5. Music widget: blurred album-art gradient background, title + station, small badge, thin progress line, prev / **accent-blue round play** / next.
6. Stat pills: CPU % (chip icon), RAM % (memory icon), volume % (speaker).
7. Tray overflow chevron → popover grid of tray icons, themed.
8. Clock (time + date, two lines), show-desktop sliver at the far right.

Materials: matte = flat fill + very fine grain + 1 px top inner highlight + soft contact shadow; wells are a slightly darker tint of the theme; corners fully rounded (pill).

---

## 2. Cloudy's take (better, not a clone)

We copy the **features and behaviour**, not Lucent's branding. Our design is our own:

- **Start button default = your animated pet** (Tangerine Bun, Comet Axolotl …) sitting in the slot; it reacts to agents (thinking / done) like the desktop pet. Custom image/GIF still supported.
- **The desktop pet perches on the dock** instead of the old taskbar (existing `place_on_taskbar` gets a dock-aware floor).
- Music widget reuses `media.rs` (SMTC), volume reuses `mixer.rs`, island stays at the top.
- One renderer draws the dock shape (rounded pill + bulge) for **all** themes, so the bulge exists in matte themes too (matte bump with soft sheen) and in Liquid Glass (true refraction).

### Themes: 9 matte + Liquid Glass
Each theme = fill, well, text, muted, accent (play button / toggles), divider, highlight, shadow. All text pairs WCAG AA.

| id | Name | Fill | Well | Text | Accent |
|---|---|---|---|---|---|
| `oat` | Oat Milk (default) | `#E8E1D4` | `#DCD3C3` | `#2B241B` | `#2F6BFF` |
| `obsidian` | Obsidian | `#17171A` | `#232328` | `#F2F2F4` | `#4C8DFF` |
| `porcelain` | Porcelain | `#F5F5F3` | `#E9E9E6` | `#1D1D1F` | `#2F6BFF` |
| `cobalt` | Cobalt | `#2A43B5` | `#2238A0` | `#FFFFFF` | `#9DB8FF` |
| `amethyst` | Amethyst | `#5A2A99` | `#4C2285` | `#FFFFFF` | `#D4B8FF` |
| `teal` | Deep Teal | `#2E6B62` | `#265B53` | `#FFFFFF` | `#9FE3D6` |
| `lagoon` | Lagoon | `#2794B0` | `#1F8199` | `#FFFFFF` | `#D6F6FF` |
| `rose` | Rose | `#C9467C` | `#B33B6C` | `#FFFFFF` | `#FFD3E4` |
| `tangerine` | Tangerine | `#E8722E` | `#D46526` | `#FFFFFF` | `#FFE2CC` |
| `glass` | Liquid Glass | refracted wallpaper | 8% white | auto (light/dark from wallpaper luminance) | `#2F6BFF` |

Final hex values get tuned on-screen against 3 wallpapers (light, dark, busy) before sign-off.
Theme switch: 260 ms cross-fade of the shape colour + content, no layout change, no window resize.

---

## 3. Architecture

### Windows (Tauri)
- `dock-<monitorId>`: one transparent, frameless, always-on-top, skip-taskbar window **per monitor**, full monitor width × (bar 56 px + 72 px headroom for bulge/tooltips). Created/destroyed on display changes. Fixed size: all motion happens inside (no window resize = no flicker).
- `dockmenu`: Cloudy start menu (Win key / start click).
- `docktray`: tray overflow popover.
- `miniplayer`: detached music player (persisted position per monitor).
- `genie`: transient full-screen transparent overlay used only during a minimise/restore animation.
- Click-through outside hitboxes reuses `pet_window::OverlayState` + the 16 ms loop (OVERLAYS becomes a dynamic set).
- Windows start hidden and are shown only after first paint (kills the white flash).

### Rust: new `dock/` module
| File | Job |
|---|---|
| `appbar.rs` | Register each dock window as an AppBar (`SHAppBarMessage` ABM_NEW/QUERYPOS/SETPOS) so maximised windows stop above the dock. |
| `taskbar.rs` | Hide / restore `Shell_TrayWnd` + `Shell_SecondaryTrayWnd`. Restore on: quit, panic hook, `Ctrl+Alt+Shift+R` (RegisterHotKey), "Restore and quit" menu, explorer restart (`TaskbarCreated` message), and a **watchdog** (`cloudy-hook.exe --watch <pid>`) that restores the taskbar if Cloudy is killed. A `dock.taskbarHidden` flag repairs state on next launch. |
| `windows.rs` | Running app list from `EnumWindows` (alt-tab rules: visible, unowned, not tool window, not cloaked) + `SetWinEventHook` (create/destroy/show/hide/foreground/minimize/name change). Event-driven, no polling. Group by app (exe path / AUMID). |
| `icons.rs` | High-res icons (`IShellItemImageFactory`, 64 px) for exe + UWP (AUMID); PNG data URL cache keyed by path. |
| `apps.rs` | Start-menu `.lnk` + UWP app index for search and pinning; launch via `ShellExecuteW` / `IApplicationActivationManager`. Pinned list stored in SQLite. |
| `stats.rs` | CPU % (`GetSystemTimes` deltas), RAM % (`GlobalMemoryStatusEx`); 1 s cadence, emitted only on change. |
| `tray.rs` | Tray overflow icons via UI Automation of the notification area; click forwards an Invoke. **Spike first** (see risks). |
| `wallpaper.rs` | Per-monitor wallpaper path + fit (`IDesktopWallpaper`), served to the dock webview as a texture; reloads on `WM_SETTINGCHANGE`. |
| `winkey.rs` | Low-level keyboard hook: lone Win tap opens the Cloudy menu; a second tap while it's open passes through to Windows Start. Win+<key> combos untouched. |
| `genie.rs` | Capture (`PrintWindow` PW_RENDERFULLCONTENT) → disable the native transition per window (`DWMWA_TRANSITIONS_FORCEDISABLED`) → show `genie` overlay → minimise/restore. |
| `quick.rs` | Menu toggles: Wi-Fi/Bluetooth (WinRT `Windows.Devices.Radios`), Visible in captures (`SetWindowDisplayAffinity` WDA_EXCLUDEFROMCAPTURE), open Windows Settings. |

New crates/features: `tauri-plugin-dialog` (image picker), `windows` features `Win32_UI_Accessibility`, `Devices_Radios`, `Win32_Graphics_Dwm`, `Win32_Storage_FileSystem`. No paid services.

### Frontend: `src/dock/`
- `DockWindow.tsx`: layout + state; `useDockModel` subscribes to `dock://apps`, `dock://stats`, `media://state`, settings.
- `LiquidShape.ts`: **WebGL2** renderer for the bar shape. SDF = rounded pill ∪ smooth bump (smooth-min with a raised-cosine at cursor x). Glass mode: samples the wallpaper texture at the window's screen offset, refracts by SDF normal (lens strength higher inside the bump), light chromatic split on the rim, specular top highlight, fresnel edge, subtle tint. Matte mode: same SDF, flat fill + grain + sheen on the bump. Renders **only while something moves** (spring not at rest), otherwise idle at 0 % GPU.
- Springs: bump x and height use a critically damped spring (stiffness ~420, damping ~38) so it never overshoots or wobbles.
- `StartSlot.tsx` (pet / image / GIF, Fill|Whole, resize handle), `AppIcon.tsx` (tooltip, running dot, bounce on launch, right-click menu, drag-to-reorder), `SearchField.tsx`, `MusicPill.tsx` (art-tinted gradient, detach drag), `StatPill.tsx` (tabular numerals, fixed width), `Clock.tsx`.
- `dock/themes.ts` + `dock/tokens.css`: theme tokens above.
- `i18n/`: string tables + `dir="rtl"` mirroring.

---

## 4. Phases

Each phase ends with typecheck + lint + cargo build + a manual run checklist; output pasted in the report.

| # | Phase | Contents |
|---|---|---|
| D0 | Safety + skeleton | `dock/` module, per-monitor windows, AppBar, taskbar hide/restore with every restore path + watchdog, settings keys, Settings toggle "Use Cloudy dock". |
| D1 | Shell + themes | Layout, 9 matte themes + glass token set, cross-fade, clock, divider, show-desktop, theme picker with mini previews. |
| D2 | Apps | Running windows, icons, pinned, click = launch / focus / minimise, tooltips, running dots, right-click menu, drag reorder. |
| D3 | Widgets | Search/launcher, music pill, CPU/RAM/volume pills, tray overflow popover (after spike). |
| D4 | Liquid glass bulge | Wallpaper texture per monitor, WebGL shape renderer, bulge spring, every theme, every monitor, "Bulge effect" toggle. |
| D5 | Start button | Animated pet default, stretch handle (width persisted), custom image/GIF (validate type ≤ 8 MB, downscale stills, copy into app data), Fill / Whole image, square or banner. |
| D6 | Detachable music player | Drag out → `miniplayer` window with hand-off (no visual jump), drag back to re-dock, art tint, position memory. |
| D7 | Cloudy menu + Win key | Menu window, search, pinned grid, quick toggles, account row/power, Win-key double-tap behaviour. |
| D8 | Genie | Dock-initiated minimise/restore with genie warp; title-bar minimise best-effort. |
| D9 | Polish | Auto-hide (any-screen reveal), pet perches on dock, i18n + RTL, reduced motion, a11y labels, perf budget check (idle < 0.5 % CPU, 60 fps while animating). |

## 5. Smoothness rules (the "zero flicker" contract)
- Never resize or move a dock window to animate. Animate inside with transform/opacity or the WebGL shape.
- Show windows only after the first frame is painted.
- Fixed-width numerals (`font-variant-numeric: tabular-nums`) and reserved widths for every live value.
- One rAF loop per window, stopped when idle. No layout reads inside animation frames.
- Event-driven Rust side (WinEvent hooks); emit only on change.
- `prefers-reduced-motion`: bump and genie become fades.

## 6. Risks / uncertainty
- **Tray icons**: Windows has no public API to list another process's tray icons. UI Automation of the hidden taskbar may or may not work on this build; spike in D3. Fallback: chevron opens Windows' own overflow flyout.
- **Genie on title-bar minimise**: by the time Windows reports the minimise, the window may already be gone from screen; dock-initiated minimise is reliable, title-bar minimise is best-effort.
- **Do not disturb**: Windows Focus has no public API. Our toggle silences Cloudy's own notifications and opens Focus settings.
- **Replacing the taskbar** touches the system. Every restore path above is mandatory before the dock is enabled by default.
- **14 languages**: I can build the i18n + RTL system and English; machine-written translations for 13 more languages need a native check before shipping.

## 7. Scale
Hardened, all of D0–D9: large (multi-session). D0–D5 are the core; D6–D9 follow.

## 8. Progress (2026-12-06)

| Phase | State |
|---|---|
| D0–D5 | Done, run-tested on Windows 11 (taskbar swap + watchdog, apps, themes, glass + bulge, stretch, launcher). |
| D6 Detachable player | Built: drag the pill off the dock, floating art-tinted card, drop on the dock to re-attach, position remembered. |
| D7 Cloudy menu + Win key | Built: Wi-Fi/Bluetooth radios, Clear mode, Music ambience, Do not disturb (Cloudy reminders stay quiet), Bulge, Visible in captures, power menu with confirm; lone Win tap opens Cloudy, second tap opens Start. |
| D8 Genie | Built for minimise/restore started from the dock (capture → overlay → instant minimise → warp). Title-bar minimise keeps Windows' animation. |
| D9 Polish | Auto-hide, dock/launcher/player strings in EN + FIL, reduced motion respected. Not done: 14 languages + RTL (needs the whole app translated and a native-speaker check), tray icons (no public API; needs a spike). |
| Merge note | Dock windows use their own WebView2 profile with the GPU on; the rest of Cloudy keeps `--disable-gpu`. |


## 9. Round 2 plan (2026-12-07): finish D9

| Step | Work | Done when |
|---|---|---|
| R1 Auto-hide by default | `dock.autohide` defaults to on. The bar slides away 600 ms after the cursor leaves and comes back when the cursor touches the bottom edge of that screen. It stays up while a menu, the launcher, a drag or the tray popover is open. Win key / launcher open also reveals it. Maximised windows use the full screen (1 px reserve). | Hover-bottom reveal and hide seen on screen. |
| R2 Tray icons | `dock/tray.rs`: a hidden top-level `Shell_TrayWnd`-class window kept above Explorer's so `Shell_NotifyIcon` (WM_COPYDATA) reaches Cloudy first. Every message is forwarded unchanged to Explorer (so Windows keeps working, incl. AppBar calls), icons are decoded (HICON → PNG) and kept in a list. `TaskbarCreated` is broadcast once so running apps re-add their icons. Dock: tray chevron opens a themed popover grid; left click / right click are delivered with the app's callback message (v0–v3 and v4 formats), with foreground rights handed over so their menus open. Removed when the dock turns off. | Real tray apps listed with icons; left and right click work. |
| R3 Title-bar genie | Polls the left button (no hooks). On press, hit-tests the window under the cursor (`WM_NCHITTEST`, 40 ms timeout). On `HTMINBUTTON`: capture the window, turn off Windows' minimise animation for it, and pre-paint the overlay. If it minimises within 1.5 s, the overlay warps into its dock icon (icon rects are published by each dock window); otherwise everything is undone. | Title-bar minimise pours into the icon. |
| R4 14 languages + RTL | English, Filipino, Español, Français, Deutsch, Português (Brasil), Italiano, Türkçe, Русский, 日本語, 한국어, 简体中文, العربية, עברית. Every key in every language (type-checked). `dir="rtl"` for Arabic/Hebrew: menus, launcher, settings and the dock itself mirror. Machine-written; flagged for native review. | Type check + a test that every language has every key and the same placeholders. |
| R5 Installer | Release build (NSIS), install over the current Cloudy, launch, screenshot. | Installed build shows the dock. |
