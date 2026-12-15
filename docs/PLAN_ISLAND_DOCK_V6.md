# Island + Dock v6 — implementation plan

Status: **built** (2026-12-16, branch `feat/island-dock-v6`), tier hardened, all six phases.
Not built: the Windows share sheet on the shelf, an airplane-mode tile, and the island growing into a drop target when a file drag nears the top of the screen.
CPU temperature on this Lenovo still reads empty through the helper (FPS works); helper 0.0.2 adds a diagnostic and a fix to try.
Base: `feat/island-settings` (PR #8, open) = `main` + the island Settings page.
Work happens in a separate worktree (the main checkout is shared with other sessions).

---

## 0. What I found (root causes, read from the code)

| # | Finding | Where |
|---|---|---|
| A | Clicking the dock's volume pill only mutes: it calls `dock_volume { toggleMute: true }`. The scroll wheel is the only way to change the level. | `src/dock/Widgets.tsx` `StatPills` |
| B | Magnification is **turned off in the Full bar layout**, which is the default (`magnifyOn = !bar && …`). | `src/dock/DockWindow.tsx:86` |
| C | In the icons-only layout it feels rough: it runs on the core's cursor feed (a 16 ms sleep, which Windows rounds to about 30 Hz), with no easing. Icons snap back on leave, neighbours don't make room, and it measures every icon each event (layout reads). | `DockWindow.tsx` `magnify`, `pet_window.rs` loop |
| D | The CPU and RAM pills are plain `div`s, so clicking them does nothing. There is no GPU data anywhere. | `Widgets.tsx` `Stat`, `dock/stats.rs` |
| E | The island has no quick-controls page. Wi-Fi and Bluetooth are on/off only (no network name or list), and they live in the launcher. | `dock/quick.rs`, `LauncherWindow.tsx` |
| F | There is no weather, no lyrics, and no expanded music view. The island window is a fixed 480×340, too small for a lyrics view. | `tauri.conf.json`, `MediaPage.tsx` |
| G | Popups are short "flashes" (HUD, toast, download, power, privacy). Each shows one line, has no actions and no queue, and a newer one replaces the older. | `src/island/live.ts`, `LiveActivity.tsx` |
| H | The shelf shows icons only: no thumbnails, single select, a fixed 84 px tile row. | `ShelfPage.tsx` |

**Sensor reality on this PC (tested today, no admin):**
- GPU (RTX 3060 Laptop): temperature, usage and VRAM are readable through NVIDIA's driver library (NVML). ✅
- CPU temperature: ❌. There is no ACPI thermal zone, and Lenovo's GameZone sensor refuses access without admin.
- FPS: ❌ without admin. It needs Windows event tracing (the PresentMon method), which requires admin rights or the "Performance Log Users" group.
- Game detection: ✅. Windows' Game Bar list holds 97 known games on this PC.
- Wi-Fi network name (SSID): ✅ visible (location permission is on). The plan still handles Windows 11 24H2 hiding it when that permission is off.

---

## 1. Shared foundations (built once, used by island and dock)

- **F1 Sensors service** (`sensors.rs`): CPU %, clock and model; RAM used/total; GPU usage, temperature, VRAM, clock and power (NVML loaded only when needed, with a DirectX-kernel fallback for AMD/Intel); disk and network speed; battery. A 60-sample history feeds the sparklines. It samples only while a screen that shows the data is open (1 s); otherwise nothing runs.
- **F2 Weather service** (`weather.rs`): Open-Meteo (free, no key). Location comes from a city search by default, or from "Use my location" through Windows Location (optional). Refreshes every 20 min, is cached in SQLite, and shows "Updated 2 h ago" when offline. °C or °F follows the locale and can be changed.
- **F3 Lyrics service** (`lyrics.rs`): LRCLIB (free, no key). Opt-in, cached per song, with an LRC parser (unit-tested), plain-text fallback and a ±0.5 s timing nudge.
- **F4 New dock popovers**: `stats`, `volume`, `network`, `weather`. They reuse the existing dock-menu window (Acrylic, keyboard, outside-click close).
- **F5 WeatherScene component**: one animated scene for the island page, the dock popover and the pill icon (see I3).

## 2. Island

**I1 Game mode**
- *Auto*: the foreground app is fullscreen or borderless **and** it is in Windows' game list **or** it has used the GPU heavily for 5 s. *Manual*: Auto / On / Off in island settings, a Quick Controls tile, and a hotkey (Ctrl+Alt+G).
- *Pill becomes a HUD*: `FPS 144 · CPU 38% · GPU 71° 97% · 12:41`, with smooth number tweens and green/amber/red thresholds.
- Hover-open is disabled while playing (no accidental opens or focus stealing); the hotkey expands it.
- *Expanded*: big FPS with a 60 s graph and 1% low, frame-time graph, CPU/GPU gauges (temperature, usage, clock), VRAM, RAM and session timer.
- Popups other than urgent ones are held during play and shown as a digest when you exit ("3 notifications while you played"). The pet sleeps.
- Limit: exclusive-fullscreen games draw over every overlay. Most modern games use borderless mode.

**I2 Music, lyrics and the Now Playing view**
- The pill shows the cover art and the current lyric line, synced and cross-fading line by line. It falls back to the title.
- Clicking the pill, or the dock's music pill, opens **Now Playing**. *Exact layout waits for your reference image.* Default: large art, a slowly moving background made from the art's colours, title/artist, a seek bar, controls, that app's volume, and a lyrics column where the current line is lit and auto-scrolls. Click a line to jump to it. Includes "Lyrics: LRCLIB" credit, plus no-lyrics and plain-lyrics states.
- The island window grows to about 640×480. Clicks outside the shape still pass through.

**I3 Weather (2.5D motion)**
- Island page: big temperature, condition, high/low, feels-like, a 12-hour strip, 7-day range bars, sunrise/sunset arc, and optional air quality.
- Scene: layered sky (day/dusk/night from real sunrise/sunset times), soft volumetric clouds, sun glow, rain/snow particles, lightning flashes. It tilts with the cursor (parallax).
- It animates only while visible. With reduced motion it is a still image.
- The idle pill can show a tiny weather glyph and the temperature next to the clock.

**I4 File shelf**
- Real thumbnails (images, video, PDF via Windows shell thumbnails), a type badge and the size.
- Two views: grid, or a stacked "pile" that fans out on hover.
- Multi-select (click, Shift, Ctrl) and drag the whole selection out.
- Actions: Open, Show in folder, Copy, Copy path, Share (Windows share sheet), Zip, Remove.
- Auto-clear option: 1 day / 7 days / never.
- Drop moment: a magnetic glow and files that "fall in" with a spring. A count badge shows on the pill.
- Best effort, to verify: the island grows into a big drop target when a file drag nears the top of the screen.

**I5 Quick Controls page (Control Center style)**
- Connectivity block:
  - Wi-Fi: network name, signal bars, and a list of nearby networks; connect to known ones, new ones open Settings.
  - Bluetooth: paired devices, connected state, battery where Windows reports it.
  - Airplane mode.
- Tiles: Do not disturb, Game mode, Keep awake, Dark mode, Mic mute, Screenshot, Settings.
- Wide sliders: Brightness, and Sound with an output picker (Speakers / Headphones / HDMI). Spring fill, wheel and arrow keys, value bubble, a tick at 0 and 100.
- Limits: Windows has no public way to connect or disconnect most Bluetooth devices (those rows open Settings). Night light has no public API (it links to Settings).

**I6 Smart popups**
- One popup system replaces the flashes.
  - Priority queue (urgent > normal > ambient).
  - Coalescing: five volume steps make one HUD; three Discord toasts become "3 from Discord".
  - Hovering pauses the timer, which shows as a thin progress line. Click to expand, scroll up to dismiss.
  - Respects Do not disturb, quiet hours and game mode, and offers "Mute this app".
- Three sizes that morph from the pill with a spring:
  - compact 250×34: HUD, ambient
  - medium 360×64: notifications, downloads, devices
  - large 420×110: agent requests, screenshot preview
- Catalogue:
  - Agents: agent needs you (Approve / Open), agent done.
  - Notification mirror (icon, title, body, Open).
  - Bluetooth device connected, with a battery ring.
  - Charging (animated fill) and low battery at 20% and 10%.
  - Download done (thumbnail, Open / Show / Shelf).
  - Screenshot taken (thumbnail, drag out, Copy).
  - Wi-Fi connected or lost.
  - Track change (art bloom, optional).
  - Focus timer done, reminders, mic/camera, and a restyled volume/brightness HUD.

## 3. Dock

**D1 Magnification ("buttery")**
- Driven by the dock's own mouse events at display rate (not the 30 Hz core feed), with a per-icon spring each frame.
- Smooth easing in and out, no snapping. Icon centres are cached once per layout; only transforms change.
- *Icons-only layout*: true macOS spread. Slots widen so neighbours make room, and the glass shape follows each frame.
- *Full bar layout*: now turned on. Icons grow up to about 1.45× (28 → 40 px fills their own 40 px slot, so search, music and stats never shift), lift, and spread a little within the app group.
- Setting: Off / Subtle / Normal / Large. Off with reduced motion. The tooltip follows the enlarged icon.

**D2 Weather on the bar**
- A chip between music and stats: animated 20 px icon and the temperature. It animates on hover; otherwise it is a still frame.
- Clicking opens a weather popover (300×380 WeatherScene card: now, hourly, 5-day).
- On the icons-only or side dock, weather lives in the island instead, as the clock does.

**D3 CPU / GPU / RAM**
- A new GPU pill. You choose which pills show.
- Clicking any pill opens a **System** popover:
  - Three animated ring gauges, each with a 60 s area sparkline.
  - CPU: model, GHz, cores/threads, top 3 apps by CPU (with icons).
  - GPU: name, temperature, VRAM, watts.
  - RAM: GB used/total, top 3 apps by memory.
  - Disk and network speed.
  - An "Open Task Manager" link.

**D4 Volume**
- *Click* opens a volume popover:
  - Big slider (drag, wheel, arrows) with a mute button.
  - Output device picker.
  - Top 4 apps with their own mini sliders (reusing the mixer).
  - A "Sound settings" link.
- The wheel on the pill still adjusts the level.

**D5 Wi-Fi in the ^ tray**
- A quick row at the top of the tray popover:
  - Wi-Fi tile (network name, signal, on/off, chevron → nearby networks inline).
  - Bluetooth tile.
- Plus a small Wi-Fi status glyph next to ^ (signal, or a crossed-out icon when offline).

## 4. Cross-cutting

- New island settings: Game mode, Lyrics, Weather (location, units), popup categories, and which dock pills show.
- **Privacy**, both opt-in and both added to PRIVACY.md:
  - Weather sends the chosen place's coordinates to open-meteo.com.
  - Lyrics send the song title and artist to lrclib.net.
- Everything stays free (memory: no paid services).
- Performance budget: idle CPU of dock + island stays within +1 point of today. Animations run only while visible, and sensors run only while watched.
- i18n: new strings go into all 14 dock languages (machine-written, as before).

## 5. Phases (each verified before the next)

1. Dock fixes: D4 volume, D5 Wi-Fi, D1 magnification, F1 + D3 stats.
2. Island: I5 Quick Controls, I6 smart popups.
3. Music: F3, I2 (after your image).
4. Weather: F2, F5, I3, D2.
5. Game mode: I1 (plus the helper, if approved).
6. Shelf: I4.

Proof per phase:
- Checks: typecheck, vitest, `cargo test`, clippy, `npx tauri build --no-bundle`.
- Screenshots of each surface through CDP (port 9333).
- Idle CPU/GPU before and after.

## 6. Decisions needed

1. **Music reference image**: it didn't come through. Please attach it.
2. **FPS + CPU temperature**:
   - (A) No admin: GPU + CPU usage only.
   - (B) Recommended: a one-time opt-in "Cloudy Sensors" helper that starts at sign-in with admin rights (one UAC prompt). It adds FPS, 1% lows and CPU temperature (fans on Lenovo).
3. **Weather "3D"**:
   - (A) Recommended: 2.5D parallax scene. Light on the GPU.
   - (B) Real WebGL 3D scene (three.js, about +150 KB, GPU cost while open).
4. **Online sources**: OK to use LRCLIB (lyrics) and Open-Meteo (weather), both opt-in?
5. **Tier**: minimal / balanced / **hardened (recommended)**.
   - Minimal: dock fixes, simple weather card, lyrics in the pill, basic Controls page. About 1–2 sessions.
   - Balanced: everything above except the helper and the global drag peek. About 4 sessions.
   - Hardened: plus helper (if 2B), output switching, Bluetooth battery, all 14 languages, parser tests, before/after perf numbers. About 6 sessions.
6. **PR #8**: merge it first and build on `main` (recommended), or stack on its branch?
