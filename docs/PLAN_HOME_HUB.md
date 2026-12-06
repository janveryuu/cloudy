# Cloudy Home: plan

Goal: one big window ("Cloudy Home") opens before the pet. Sign-in, setup and every
setting, game page and tool live there. Sakura-pink glass, light and dark.

## Launch flow

1. Splash (unchanged).
2. Cloudy Home opens when setup isn't done yet, or when **Open Home on launch** is on
   (default on). Otherwise the pet and island start straight away.
3. Home steps, first run only: **Sign in** (GitHub / Google, or "Continue without an
   account") → **Setup** (pet, companions, typing, reminders, agents, launch) → **Dashboard**.
4. The pet and island stay hidden until the user presses **Launch Cloudy** or closes Home.
   They come back based on the **Companions** setting.

## Companions setting (`app.mode`)

- `both` (default): pet + notch island
- `pet`: pet only
- `island`: island only

Applied live from Rust (`companions.rs`) whenever the setting changes.

## Dashboard sections (sidebar)

- Overview: greeting, level/XP, coins, streak, today's tasks, quick actions, agents
- Your pet: choose a pet and Classic look, rename, typing reactions, frame rate
- Rewards & store: the full closet, built in
- Farm: the full farm, built in
- Pet lab: the full lab, built in
- Focus: start/stop a timer, presets
- Agents: connect Claude / Codex / Gemini / Antigravity
- Reminders: water, stretch, eyes, posture
- Appearance: Home light / dark / system, menu theme, language
- Account: sign in, sync, sign out, delete
- Data & privacy: backups, restore, reset, privacy promises
- Help & FAQ: search, bug report
- Settings: companions, open Home on launch, start with Windows, sounds

## Entry points

- Tray: "Open Cloudy Home" (new); "Open pet lab" now opens Home → Pet lab.
- Opening Cloudy again (second launch): opens Home.
- Pet menu: an "Open" row (Home, Store, Farm, Pet lab) opens Home on that page. Data &
  privacy and Help live only in Home.

## Design

- Painted sakura gradient with soft radial blobs behind 3 glass panels (title bar, sidebar,
  content). No live blur anywhere: Cloudy renders in software (`--disable-gpu`), where
  `backdrop-filter` repaints whole panels every frame. A translucent tint over the soft
  backdrop reads as frosted glass for free.
- Opaque window (no per-pixel alpha); Windows 11 draws the rounded corners and shadow.
- Endless decorative loops pause while Home isn't the active window, and in Battery saver.
- Scoped tokens on `.home-root`, so built-in Store/Farm/Lab pick up the glass look
  without code changes.
- Light is the default for everyone. Light: petal white glass, rose accent `#b93d63`. Dark: deep plum glass, pink accent
  `#ff8fb1`. Text pairs checked for AA in `contrast.test.ts`.
- Skeleton loaders, press states, reduced motion, keyboard nav, focus rings.

## Not in scope

- Translations for the new Home strings (English for now, like Store and Farm today).
- Real OS acrylic blur (WebView2 software rendering makes it lag).
