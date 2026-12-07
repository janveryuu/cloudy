# Cloudy Home v2: plan (built 2026-12-07)

Seven changes from the 2026-12-07 review. Nothing is built yet. Decisions you need to make are marked **DECIDE**.

## What I found in the code

- **Launch.** In the title bar, `Launch Cloudy` calls `launch(false)`, so Home stays open (`home/HomeWindow.tsx`). `home.onLaunch` defaults to `"1"` (`settings.rs:24`), so Home opens on every boot, including autostart.
- **Sign-in already exists.** It is the first stage (`onboarding.step = "signin"`, `home/SignIn.tsx`) and offers GitHub/Google through Supabase or "Continue without an account".
- **Glass is painted, not real.** The Home window is opaque on purpose, because every window runs with `--disable-gpu` and a transparent window costs a full alpha blend each frame (`windows.rs:55`). The dock already has its own WebView2 profile with the GPU on, and the pet menu already uses real Acrylic (`windows.rs` `glass::apply`).
- **Agents already connect for real.** The toggle writes a `cloudy-hook` entry into `~/.claude/settings.json`, `~/.codex/hooks.json` and the Gemini/Antigravity configs. The original file is backed up and the write is atomic (`agents/installer.rs`). Your screenshot showing "Claude · Thinking" is that hook working. Gaps:
  - "Connected" only means the entry was written. It doesn't mean a signal has arrived.
  - Nothing tells you that a session already running must be restarted.
  - Nothing repairs the hook if the hook exe path changes after an update.
- **The dock has no settings in Home.** It is configured only from the pet menu (`MenuWindow.tsx`).

## Phase 1: Launch closes Home, companions start on boot (item 7)

- `Launch Cloudy` calls `launch(true)`: the pet, island and dock come out and Home closes.
- The same applies to the last onboarding step, the Overview "Launch" card and the window ✕.
- `home.onLaunch` default becomes `"0"`.
- A one-time migration (`migrated.homeOnLaunch`) sets it to `"0"` for existing users, so every boot and autostart goes straight to the companions.
- Home still opens on first run, after a crash (it opens on Help), from the tray, from the pet menu and on a second launch.
- The Overview "On your desktop" card loses the "Waiting in Home" state. It becomes a live status card with quick toggles.
- **DECIDE:** should the migration flip existing users who turned "Open Home on launch" on themselves? I can't tell those users apart from the default. My recommendation is yes, flip everyone once, because the setting stays in Settings.

## Phase 2: Real glass and two signature themes (item 2)

- **Real see-through glass.** The Home window becomes transparent with Windows Acrylic, which blurs the live wallpaper and the windows behind it.
  - It gets its own WebView2 profile with the GPU on, the same approach as the dock.
  - Panels become translucent tints with a specular top edge, a hairline inner border, a soft depth shadow and a faint noise grain. These are the details that make glass read as premium.
  - Text contrast stays AA. `contrast.test.ts` is extended to check text against the worst-case backdrop.
- **Fallbacks.** Windows 10, Battery saver and Windows "Transparency effects: off" fall back to today's painted glass automatically.
- **Two themes**, as a new setting `home.theme` = `sakura` | `azure`, each with light and dark:
  - **Sakura Glass:** today's pink, refined.
  - **Azure Glass:** a new premium blue-cyan. I recommend a deep azure accent (around `#2f6bff`) with a cyan glow (around `#38d5ff`). Cyan alone fails AA on light glass, so it is used for highlights only.
  - The theme applies to Home, built-in Store/Farm/Lab (scoped tokens) and the default dock and menu themes for new users.
- **Risk:** Microsoft documents that Acrylic can lag while dragging or resizing on some Windows 11 builds.
  - I'll build a spike first and show you before rolling it out.
  - If it lags, the plan B is Mica Alt. Mica Alt shows your wallpaper's colours smoothly but not the windows behind.
- **DECIDE:** Acrylic, which is truly see-through (recommended), or Mica, which is smoother but shows wallpaper colour only.

## Phase 3: Collapsible sidebar (item 2)

- A collapse button at the top of the sidebar, plus the shortcut **Ctrl+B**.
- Collapsed, the sidebar becomes a 72px icon rail with tooltips, and the profile chip becomes the avatar only.
- The collapse animation runs about 220ms and respects Reduced motion.
- The state is saved in a new setting, `home.sidebar`.
- The sidebar collapses automatically when the window is narrower than 1100px.
- **DECIDE:** an icon rail (recommended, keeps one-click navigation) or fully hidden behind a menu button.

## Phase 4: New-user flow (item 1)

The flow is Splash → **Sign in** → **Onboarding** → Dashboard. Every step saves, so quitting midway resumes where you left off.

1. **Sign in (redesigned).**
   - A full-bleed glass hero, a live pet, and GitHub/Google buttons with loading, disabled and error states.
   - The privacy line is kept.
   - **DECIDE:** keep "Continue without an account" (recommended: Cloudy is free and local-first, and login only adds sync), or make an account required.
2. **"How will you use Cloudy?"** Two large cards:
   - **Developer:** works with AI coding agents. This choice adds the "Connect agents" step and shows agent status on the island.
   - **Everyday:** focus, music, breaks, a desk buddy. This choice skips the agent step, and the island leads with music and clock.
   - Saved as `user.kind`. It can be changed later in Settings.
3. **Look:** Sakura Glass or Azure Glass, each as a live mini preview of Home. Light, dark or Auto is picked on the same screen.
4. **Choose your pet** (existing step).
5. **What's on your desktop.** Three visual cards with animated mini previews:
   - Pet only
   - Pet + island
   - Pet + island + dock
   - The dock card explains that the dock **replaces the Windows taskbar** and shows the restore shortcut (Ctrl+Alt+Shift+R) before you confirm.
   - "Island only" moves into Settings.
6. **Typing reactions → Reminders → Agents** (developers only). These are the existing steps, restyled.
7. **All set:** a summary and **Launch Cloudy**, which brings out the companions and closes Home (Phase 1).

## Phase 5: Dock in Settings (item 6)

- "On your desktop" becomes the same three cards as onboarding plus an "Island only" option.
- A new **Dock** card:
  - an on/off switch
  - a theme picker with previews
  - auto-hide, Win key opens Cloudy menu, monitors, Start button style, genie effect
  - the restore shortcut shown
- These are the same settings the pet menu uses, so the two stay in sync live.

## Phase 6: Agents page (item 3)

Toggling an agent already connects it for real. The work is to make the page trustworthy and clear.

- **One card per agent** with a logo, a detected version or path, and a three-state badge:
  - **Not installed**
  - **Connected, waiting for first signal**
  - **Live**, with "last signal 2 min ago"
- **Test connection:** runs `cloudy-hook` with a test event and confirms the core received it. It shows "Working ✓", or a plain-language fix.
- **Restart hint:** after connecting, the card says "Restart open Claude sessions to start tracking". Agents read hooks at session start.
- **Auto-repair:** if an update moves the hook exe, Cloudy rewrites its own entry on startup. Other tools' hooks are never touched.
- A "What Cloudy can see" disclosure that lists the exact events used.

## Phase 7: Reminder intervals (item 4)

I recommend against an iPhone-style wheel.

- **Why not a wheel:** wheels are a touch control. With a mouse they are slow and imprecise, and they hide the options. Apple's guidance positions them for short ordered lists on touch.
- **Proposed instead, per reminder:**
  - **Preset chips** (15 · 20 · 30 · 45 · 60 · 90 min): one click and always visible.
  - **Custom:** a pill you can type into, scroll with the mouse wheel, or nudge with ± and the arrow keys. Clamped to 5–240 min.
  - A **"Next in 12 min"** live countdown and a **Snooze/Skip next** action.
  - **Optional quiet hours**, for example no nudges after 22:00.
- The card layout gets an icon, a one-line "why" (for example "20-20-20 rule for your eyes"), and a switch.
- **DECIDE:** add quiet hours now, or later.

## Phase 8: Data & privacy (item 5)

- **Removed from the UI:**
  - Save backup
  - Restore backup
  - Clear clipboard history
  - Start the game over
  - Delete all Cloudy data
- **New professional page:**
  - **At a glance:** three cards: Stored on this PC, Synced if you sign in, Never collected.
  - **What each feature uses:** agents (status events only), typing reactions (key counts, never keys), music (now-playing title from Windows), clipboard (local history, 7 days).
  - **Controls:** a switch per data source, for example clipboard history on/off and activity counting on/off.
  - **Your rights:** export my data (one JSON file) and delete your account, which links to Account.
  - **Full Privacy Policy** in-app, rendered from `PRIVACY.md`, with "Last updated" and a contact.
- **Pushback:** a way to delete your data must stay somewhere. It is a legal and Store expectation. It already exists as "Delete account" in Account, and I'll keep it there only.
- **DECIDE:** keep the silent weekly auto-backup on disk with no UI (recommended, as a safety net), or remove it entirely.

## Order, scope, proof

- **Order:** P1 → P2 (spike first, then show you) → P3 → P4 → P5 → P6 → P7 → P8.
- **Scope:** hardened, per the project tier. Roughly 3–5 focused sessions, with P2 and P4 the largest.
- **Every phase ships with:**
  - `pnpm typecheck`, `pnpm test` (vitest), `cargo test`, `cargo clippy`, `pnpm tauri build`
  - screenshots of each screen in light and dark, both themes
- **Docs:** `PLAN_HOME_HUB.md` and `PRIVACY.md` are updated to match.

## Decisions (2026-12-07)

Real Acrylic · keep "Continue without an account" · flip "Open Home on launch" off for everyone once · icon-rail sidebar · quiet hours now · keep the silent weekly backup, no UI.

## Progress (2026-12-07)

All eight phases built. Verified with `pnpm lint`, `pnpm test` (53 tests), `pnpm build`, `cargo test` (95 tests) and `cargo clippy` (no new warnings).

Not yet checked in a running app:
- Acrylic drag and resize smoothness on this machine.
- How the new onboarding and pages look with real data.
