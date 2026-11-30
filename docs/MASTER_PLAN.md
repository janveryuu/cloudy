# CLOUDY — Master Implementation Plan

> Working name: **Cloudy** (rename any time). A desktop companion that combines an AI-agent pet (inspired by Wispy) with a Dynamic-Island notch hub (inspired by Navisle), plus features neither has.
> Platforms: **Windows 10 (1809+) / 11 first**, macOS second.
> Date: 2026-11-30. Status: plan only, no code written.

---

## 0. Ground rules for this project

- **Original art and names only.** We copy *feature ideas*, never Wispy's or Navisle's art, names, set names or layouts. Every pet, set, scene and theme is redrawn for us.
- **No vendor logos on pets.** Claude, Codex and Gemini pets use *colour and personality* cues, not Anthropic/OpenAI/Google logos or marks. The Claude reference you sent is Anthropic's own pixel mascot; a blue recolour of it is still their character. We design our own blue pixel-blob instead (see §6.1). Needed before any public release.
- **Privacy is a feature.** We never read prompts, replies, file contents, or which keys you press. Only event types, counts, session ids, project folder names, model, effort, token and limit numbers.
- Global Premium App Standards (from your CLAUDE.md) apply to every screen: splash, skeletons not spinners, button states, plain-language errors, UTC storage / local display, saved state at every step, RLS, rate limits, idempotent payments, soft-delete accounts.

---

## 1. What I extracted from your videos, images and the sites

### 1.1 Wispy (video 72 s + wispy.brewedops.cloud)

| Time | Feature | Detail seen |
|---|---|---|
| 0:00 | Brand intro | White ghost, brown outline, pink blush, floating shadow underneath, sparkles |
| 0:02 | **Lives on your taskbar** | Pet stands on the taskbar line next to the clock |
| 0:03 | **Types along with you** | Feet become two little "keyboard pads"; squint-happy face; sparkle per key; tap per keypress |
| 0:05 | **Rides your scroll** | Vertical blue speed-lines either side, body bobs in scroll direction |
| 0:07 | **Loves a good pat** | Cursor strokes → body turns pink, eyes close `^ ^`, hearts float up (3 strokes = melts) |
| 0:09 | **Take it anywhere** | Drag: body tilts and trails like cloth; dizzy `@ @` face, wobbly mouth on fast shake |
| 0:12–0:17 | **Claude Code effort, live** | Pet holds a mini terminal card. **Low** = calm, mint bg, one green orb. **Medium** = blue, sparkles, keyboard feet. **High** = purple glow, determined brows, faster. **Xhigh** = orange glow, two orbs in hands. **Max** = red glow, sweat drops, shaking, fastest |
| 0:18 | **Knows when Claude is done** | Pill "✱ Claude is done", heart, sparkles, joyful jump |
| 0:20 | **When Codex needs you** | Pill "Codex needs you", surprised face, bell (rings until answered) |
| 0:22 | **Usage and sessions** (hover) | Usage card: Claude Session (resets 2h 12m) 68% left / Weekly (resets 3d 8h) 49% left; Codex Session 91% / Weekly 77%. Sessions card: project name, tokens (84k), status dot: Writing code / Needs you / Working / Idle |
| 0:25 | **Cut-ins** | 1.6 s full-screen diagonal anime band, dark purple with speed lines: "WATER TIME!", "STRETCH!", "Focus mode 25:00" (pet wears an orange headband) |
| 0:27 | **Water reminder** | Speech bubble "Time for a refill" ✔ / ✖; drinking anim; **+5 XP** |
| 0:33 | **Pomodoro focus** | Pill "Focus 25:00" counting down, headband |
| 0:36 | **XP, 50 levels** | Level bar pill "Lv 4" → "Level 5!" burst with stars, hearts |
| 0:38 | **Level 50 reward** | Floating ring of glowing "spirit piano" keys, music notes |
| 0:42 | **Store with rarity** | Rewards & Store window: tabs All/Wear/Friends/Looks/Fun/Farm; sections Head/Face/Hands/Back/Under; rarities **Common, Rare, Epic, Legendary, Mythic**; coin balance 1,240; "Today's tasks" (drink water 3×, finish a focus block, stay active 60 min) |
| 0:45–0:52 | **14 sets, 14 typing scenes** | Each set = outfit + friend + scenery that animates while typing (Holiday lights, hero city, wizard potions, pirate ship, ninja bamboo, deep-sea jellyfish, knight banners, new-year lanterns, beach waves, sakura umbrella, café table, dino eggs, space pilot, witch bat) |
| 0:53 | **Full set, full aura** | Wearing a complete set unlocks an aura + companion (robot friend) |
| 0:56 | **Grow a farm** | Cozy painted farm window: 3×3 raised beds, timers per plot, well with water drops, market stall (24/40 today), seed shop, scarecrow, "Next seed: Eggplant at level 8", farm level 7, coins 412, pet walks around; Plant / Water / Harvest / Sell |
| 0:59 | **Six menu themes** | Cream, Dark, Glass, Night, Matcha, Sakura. Menu header: name, level, coins, "4 day streak +30%", XP bar 310/500 |
| 1:02 | Platforms | Windows; Mac beta |

**Site extras:** naps when you stop (any key wakes it), edge peek (hides in the screen edge), reminders pause while you are away, Timer (15/30/45/60/custom), "Remind me" (rings until answered), agent working sub-states: *Thinking, Reading files, Running a command, Searching the web, Writing code*. Keyboard watching off by default and only counts presses. Pricing: free core, one-time Pro (store, sets, farm, cloud save, usage card).

### 1.2 Navisle (2 videos + navisle.com)

- **Notch island** at top-centre. Collapsed: a black pill. **Hover expands** with a spring into a rounded black card.
- **Pages** (scroll or click the dot rail on the right):
  1. **Clock**: date, huge thin "12:35 pm", "Manila · UTC+8", world-clock list (Manila, Brisbane), settings gear
  2. **Now Playing**: album art, title/artist, scrubber 0:41 / −2:01, shuffle / prev / play / next / repeat
  3. **Focus timer**: tabs Work time / Short break / Long break / Work sessions; − 25 min +; Pomodoro / Zen modes; play
  4. **Notes**: search, +, cards with title, checklists, strikethrough done items, progress bar, pin, "1h ago"
  5. **Inbox**: per-app filter icons (Discord, Snipping Tool, Mail, PowerShell, Defender…), trash, settings; message rows with app icon, sender, text, "19m ago"
  6. **Clipboard history**: search, pause, clear, settings; cards for images, text, links with type icon and age
  7. **Volume mixer**: output device dropdown "Speakers (Realtek)", mute, mic; master dial; per-app vertical sliders (Snipping Tool, Spotify, …)
  8. **Claude Code** (site): sessions working / needs you / finished / last action; **answer, allow, approve plans from the island**
- **Live activity** when collapsed: pill shows album art + song + animated equaliser bars; incoming notification slides in as a wider pill "Ariel: yo what's that thing…" then retracts.
- **Floating island** (latest video): *pull the notch down and it breaks free*, drag anywhere, opens and closes the same way; right-click menu **Hide for now / Settings / License / Notifications / Quit**; *hide it and the edge swallows it* (a small bump stays at top); *click the bump to bring it back*; *push it home and it is the notch again*.
- Settings: shape (notch / floating), display picker, hide in full screen, peek behaviour, focus lengths and sounds. Performance claim: <70 MB idle, <0.1 % CPU. Microsoft Store distribution, $3.99 one-time, 7-day trial.
- Roadmap they list (so we can beat them): calendar next meeting, Teams call alerts, rain/waves/fire for Zen, more coding agents.

### 1.3 Your images
- Claude pet reference: Anthropic's orange pixel mascot → you want a **blue** take (we design our own, §6.1).
- Typing-scene grid, farm, menu themes, clock card, music card, collapsed pill: all covered above.

---

## 2. Product definition

**One app, two surfaces, one pet family.**

1. **Pet layer**: one or more pets living on the taskbar / anywhere on screen. One pet per agent (Claude, Codex, Gemini/Antigravity) or one "main" pet that reacts to all.
2. **Island layer**: the notch hub (clock, music, focus, notes, inbox, clipboard, mixer, **agents**). The active pet can **sit on top of the island** and peek over its edge. This is the signature combination neither product has.
3. **Home window**: menu/popover (themes, reminders, settings), Store, Farm, Stats, Achievements.

### 2.1 Feature list (everything requested + additions)

Legend: **[W]** from Wispy, **[N]** from Navisle, **[NEW]** our addition.

**Pets**
- [W] Idle, blink, breathe, float shadow, sleep when idle (zzz), wake on any key
- [W] Type-along (tap per keypress, typing scene per set)
- [W] Ride the scroll (direction-aware)
- [W] Pat/pet (3 strokes melts, hearts, blush)
- [W] Drag with cloth-like physics, dizzy on shake, soft landing squash on drop
- [W] Edge peek (hide half in a screen edge)
- [W] Effort intensity: low / medium / high / xhigh / max
- [W] Agent states: thinking, reading files, running a command, searching the web, writing code, needs you, done, error
- [NEW] **One pet per agent**: each agent's pet appears when that agent is active; they high-five when two agents finish together
- [NEW] **Context-window meter**: pet gets visibly "full" (puffed cheeks) as the session context nears its limit, burps on compaction
- [NEW] **Error/failed-tool reaction** (sweat drop, "uh-oh" face) and **test-pass celebration** (detect `test` commands exiting 0)
- [NEW] Click-through everywhere except the pet's own shape
- [NEW] Reduced-motion mode, "quiet mode" during screen-share/full-screen, per-monitor placement memory
- [NEW] Friendship meter (pats + care) that unlocks extra idle animations
- [NEW] Time-of-day moods: sleepy cap after 11 pm, coffee in the morning, nudge to stop late at night

**Agents & usage**
- [W] Done / Needs-you alerts with bell
- [W] Usage card (5-hour session %, weekly %, reset countdowns) for Claude and Codex
- [W] Sessions card (project, tokens, live status)
- [N] **Answer, allow or deny permission prompts and approve plans from the island** (hook round-trip, §5.4)
- [NEW] Gemini CLI + Antigravity support (Wispy and Navisle lack it)
- [NEW] Today/week stats: tokens, cost estimate, sessions, time agents worked while you did other things, longest run
- [NEW] Limit-warning alerts (e.g. "Claude weekly 90 % used, resets Thu 3 pm")
- [NEW] Jump-to-session: click a session to focus its terminal/editor window

**Wellbeing & focus**
- [W] Water reminder (default 60 min) with drink anim and +XP; [W] Stretch (30 min); cut-in banners
- [W][N] Pomodoro 25/5 with long break every 4; custom lengths; [N] Zen mode
- [W] Timer (15/30/45/60/custom), Remind-me (rings until answered)
- [NEW] 20-20-20 eye-break, posture check, end-of-day wind-down
- [NEW] Ambient sounds for Zen (rain, waves, fire, café, lo-fi loop) — Navisle's own roadmap item
- [NEW] Focus mode silences inbox + pet alerts except "agent needs you"
- [NEW] Reminders pause while you are away or in a meeting/full-screen; catch-up is not spammy

**Island**
- [N] Clock + world clocks; [N] Now Playing (any player via OS media session; Spotify extras); [N] Focus; [N] Notes with checklists; [N] Inbox (Windows notifications); [N] Clipboard history; [N] Volume mixer; [N] Agents page
- [N] Notch ↔ floating, drag, edge-hide bump, right-click menu, multi-monitor
- [NEW] **Calendar page** (next meeting countdown, join button) — Navisle roadmap
- [NEW] Live activities: agent running timer, pomodoro countdown, download/timer, song — stacked and swipeable
- [NEW] Quick actions page (screenshot, colour picker, lock, mute mic) — optional later

**Game layer**
- [W] XP and 50 levels (we do 50 + "Prestige stars" after 50)
- [W] Coins, daily tasks, streak bonus (+10 %/day up to +30 %)
- [W] Store with rarity Common / Rare / Epic / Legendary / Mythic; slots Head, Face, Hands, Back, Under, Friend, Aura, Typing style
- [W] Sets (16 at launch, §6.3), full-set aura
- [W] Level-50 reward (our own: "Starlight Keyboard" ring)
- [W] Farm (plant, water, harvest, sell, seed unlocks by level, market daily cap, upgrades)
- [W] Menu themes: Cream, Dark, Glass, Night, Matcha, Sakura **+ [NEW] Ocean, Sunset, Mono, High-contrast**
- [NEW] Achievements (e.g. "100 agent tasks done", "7-day water streak"), weekly quests, seasonal events
- [NEW] Shareable pet card (PNG of your pet, level, outfit, stats) for social posts

**Account & platform**
- [NEW] Optional account, cloud save across PCs, restore purchases
- [N] Start with Windows, auto-update, signed installer, tray icon
- [NEW] Onboarding (pick pet, connect agents, permissions explained), FAQ, in-app bug report
- [NEW] Localisation-ready (English, Filipino first)

---

## 3. Tech stack (decision + why)

| Layer | Choice | Why |
|---|---|---|
| Shell | **Tauri 2** (Rust core + system WebView2 / WKWebView) | ~10× less RAM and installer size than Electron (we must match Navisle's <70 MB idle). Multi-window, transparent, always-on-top, tray, updater, deep links, single-instance — all first-party plugins. Rust gives direct Win32/WinRT access for media, audio, notifications, input. |
| Native APIs | Rust crates: `windows` (WinRT/Win32), `notify` (file watch), `axum` (localhost hook server), `rusqlite`/`sqlx` (SQLite), `tokio`, `serde`, `arboard` + clipboard listener, `raw-input` via `windows` | One process, no Node runtime |
| UI | **React 19 + TypeScript 5 + Vite** | Mature, your agents know it best |
| Styling | **Tailwind CSS v4** + CSS variables for themes | Instant theme switch, small CSS |
| Motion (UI) | **Motion (motion.dev)** springs, `layout` animations, `AnimatePresence` | Island morphing, cards, pills |
| Pet rendering | **Procedural SVG rig** in React (body path + face parts + props) animated by a custom spring/physics loop on `requestAnimationFrame`; accessory/scene art as Codex-generated PNG/WebP layers | Pets are simple vector shapes (like the video). A code rig lets effort, typing speed, drag velocity, pats all blend continuously. Claude can build and tweak it without a design tool. |
| Optional later | **Rive** state machines for premium sets | Only if a designer joins; not needed for v1 |
| State | **Zustand** (UI), Rust is source of truth; Tauri events push state to windows | Simple, fast |
| Local DB | **SQLite** (WAL) in app data dir, migrations via `refinery`/`sqlx` | Offline-first; XP, items, farm, notes, clipboard, stats |
| Cloud | **Supabase** (Auth, Postgres + RLS, Edge Functions, Storage private buckets) | Cloud save, purchases ledger, signed asset URLs, rate-limited functions |
| Payments | **Polar** or **Paddle** (merchant of record, handles PH/US tax); webhooks → Supabase with idempotency keys | One-time Pro licence + optional coin packs later |
| Audio | Web Audio in the pet window (sfx, ambient loops); Rust WASAPI for mixer | |
| Testing | Vitest + Testing Library (UI), `cargo test` (core), Playwright against Vite dev build for windows, `tauri-driver` smoke e2e | |
| Quality | ESLint (flat) + Prettier, `clippy -D warnings`, `rustfmt`, TypeScript strict | |
| CI/CD | GitHub Actions: lint, typecheck, tests, build MSIX + NSIS (Win) and DMG (mac), code-signing, Tauri updater manifest | |
| Distribution | **MSIX via Microsoft Store** (gives *package identity*, required for reading Windows notifications) + direct NSIS installer; macOS notarised DMG | |
| Monorepo | **pnpm workspaces + Turborepo**: `apps/desktop`, `apps/site` (Next.js landing + waitlist), `packages/pet-rig`, `packages/ui`, `packages/shared` (types, XP math), `crates/cloudy-hook` | |

**Rejected:** Electron (RAM/size), Flutter desktop (weak transparent multi-window + WinRT interop), pure native WinUI (no macOS reuse).

---

## 4. Architecture

```
┌─────────────────────────────── Rust core (single process) ───────────────────────────────┐
│ agent-bridge   : localhost hook server (axum, 127.0.0.1, random port + token)              │
│                  file watchers: ~/.claude, ~/.codex, ~/.gemini, Antigravity                │
│ activity       : raw-input key/scroll COUNTS, idle time, full-screen/presentation state     │
│ media          : Windows SMTC (any player) · macOS: AppleScript (Spotify/Music)             │
│ audio-mixer    : WASAPI per-app sessions, device list                                       │
│ notifications  : UserNotificationListener (MSIX) → inbox                                    │
│ clipboard      : listener + history (text/image/link), pause, exclusions (password mgrs)   │
│ scheduler      : reminders, pomodoro, farm growth, streak rollover (UTC)                    │
│ game           : XP, coins, quests, store, farm (all validated here, never in the UI)       │
│ store (SQLite) : settings, progress, notes, clipboard, stats, event log                     │
│ sync           : Supabase cloud save (debounced, conflict = per-field last-writer + merge)   │
└──────────────┬───────────────────────────────────────────────────────────────────────────┘
               │ Tauri commands (UI → core) + events (core → UI, ~30 Hz max, coalesced)
   ┌───────────┼──────────────┬───────────────┬──────────────┬──────────────────┐
   ▼           ▼              ▼               ▼              ▼                  ▼
 Pet window  Island window  Menu popover   Home window    Cut-in overlay     Splash
 (transparent,(transparent,  (themed card)  (Store, Farm,  (full-screen       (launch)
 click-through on-top,                       Stats,        1.6 s band,
 except pet)  notch/float)                   Settings)     click-through)
```

### 4.1 Windows & input mechanics
- **Pet window**: transparent, frameless, always-on-top, skip-taskbar, per-monitor DPI aware. Default `ignore_cursor_events(true)`; Rust polls the cursor at 60 Hz and turns hit-testing on only while the cursor is inside the pet's alpha-shape (hitbox sent from the UI). This gives true click-through with pettable pets.
- **Taskbar perch**: read taskbar rect (`SHAppBarMessage(ABM_GETTASKBARPOS)`), handle auto-hide, top/left/right taskbars, multi-monitor.
- **Island window**: sized to the expanded max, transparent; visible shape animates inside. Notch mode docks at top-centre of chosen display; floating mode stores position per display. Hide = slides into the edge leaving a 28×6 px bump.
- **Typing/scroll**: Windows **Raw Input** (`RIDEV_INPUTSINK`) counting key-down and wheel events only. No key codes stored or forwarded. (Less antivirus-suspicious than `WH_KEYBOARD_LL`.) Opt-in at onboarding. macOS: `CGEventTap` listen-only with Input Monitoring permission.
- **Idle**: `GetLastInputInfo`; full-screen / presenting: `SHQueryUserNotificationState` → quiet mode.
- **Performance budget**: idle <80 MB RAM, <0.5 % CPU, 0 % GPU when pet is idle-still; animations 60 fps; rendering pauses when occluded or in quiet mode; events coalesced.

---

## 5. Agent integration (the core differentiator)

I checked your machine directly. Real signals available today:

| Signal | Claude Code (v2.1.332 on your PC) | Codex (CLI 0.172 + desktop) | Gemini CLI / Antigravity |
|---|---|---|---|
| **Hooks** | `~/.claude/settings.json` → `hooks` (SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, PermissionRequest/Notification, Stop, SubagentStop, PreCompact, SessionEnd) | `~/.codex/hooks.json` (exists on your PC) — SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest, PostToolUse, PreCompact/PostCompact, SubagentStart/Stop, Stop, SessionEnd; plus `notify` in `config.toml` | Gemini CLI: `~/.gemini/settings.json` `hooks` (BeforeTool, AfterTool, AfterAgent, Notification, SessionStart…). Antigravity: `.agents/hooks.json` (PostInvocation, Stop, with `conversationId`) |
| **Live effort** | Each assistant line in `~/.claude/projects/*/*.jsonl` has `effort` and `perTurnEffort` (seen on your PC); statusline JSON has `effort.level`; default in `settings.json` `"effortLevel": "xhigh"` | `turn_context.effort` in `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`; default `model_reasoning_effort` in `config.toml` | Thinking budget/level from settings if set; otherwise "medium" |
| **Live status** | `~/.claude/sessions/<pid>.json` has `status: "busy"`, name, cwd, startedAt (undocumented — bonus signal only) | `task_started` / `task_complete` events in rollout | Hooks only |
| **Usage limits** | Statusline JSON `rate_limits.five_hour / seven_day` (`used_percentage`, `resets_at`), subscriber-only, sometimes absent | `token_count.rate_limits.primary` (300-min window) and `secondary` (10080-min), `used_percent`, `resets_at`, `plan_type` — seen on your PC (92 % / 50 %) | Not exposed reliably → show tokens + request counts only |
| **Tokens / model** | `message.usage` + `message.model` per line; `cost-state` line with `totalCostUSD` | `token_count.info.total_token_usage`, `model_context_window` | Session files / hook payloads |

### 5.1 Design: hooks first, files second
1. **`cloudy-hook.exe`** (tiny Rust binary, <1 MB, ships with the app). Every agent hook calls it with an event name. It reads the hook's stdin JSON, **strips prompt/response text**, adds agent + event, and POSTs to `127.0.0.1:<port>` using the token from `%APPDATA%/Cloudy/bridge.json`. Hard 150 ms timeout. If the app is not running it exits 0 silently. It must **never slow down or break the agent**.
2. **File watchers** (tail JSONL from last offset) fill in effort, tokens, model, rate limits, and recover state if a hook was missed or the app started mid-session.
3. **Statusline wrapper** (optional, Claude): our command reads the statusline JSON (effort + rate limits), forwards to the bridge, then runs the user's *original* statusline command and prints its output unchanged.

### 5.2 Hook installer (safe, reversible)
- Onboarding → "Connect Claude / Codex / Gemini / Antigravity" toggles.
- Merges entries tagged `"_cloudy": true` into existing config **without touching other hooks** (your PC already has `impeccable` hooks in both Claude and Codex). Backup file written first. Validate JSON/TOML after writing; roll back on failure.
- Uninstall removes only our tagged entries. Re-check on each launch; repair if an agent update rewrote the file.
- Codex shows `/hooks` trust review — onboarding explains the one-time "trust" step.

### 5.3 State machine per session
`idle → thinking → (reading | searching | running_cmd | writing_code)* → needs_you ⇄ working → done | error`.
Tool → sub-state map: Read/Grep/Glob/view → reading; WebSearch/WebFetch → searching; Bash/shell/exec → running_cmd; Edit/Write/apply_patch/replace → writing_code.
`done` shows for 8 s (pill + jump + +XP), then idle. `needs_you` rings softly every 30 s up to 3 times, persists as badge until answered.

### 5.4 Approve from the island (Navisle's best feature, extended to Codex)
- On `PermissionRequest`, `cloudy-hook` **waits** (up to the agent's hook timeout, e.g. 55 s) for the bridge's answer. Island shows: agent pet, tool, short command preview, **Allow once / Deny / Open terminal**.
- Answer → hook returns the agent's documented decision JSON. No answer → hook exits with "no decision" and the agent falls back to its normal prompt. Never auto-allow.
- Plan approval: show the plan summary only if the hook payload includes it; otherwise "Open terminal".
- Security: bridge listens on loopback only, random token, rejects non-local origins, rate-limited.

### 5.5 Effort → animation intensity
| Level | Aura | Speed | Face | Extras |
|---|---|---|---|---|
| low | none, soft mint | 0.6× | relaxed smile | 1 slow orb |
| medium | faint blue | 1.0× | smile | sparkles, keyboard feet |
| high | purple glow | 1.3× | determined brows | 2 orbs, faster typing |
| xhigh | orange glow | 1.6× | focused | orbiting orbs, small dust puffs |
| max | red pulsing glow | 2.0× | fierce + sweat | steam, micro-shake, speed lines |
Values are continuous params (`intensity 0–1`) so transitions blend over 600 ms, never pop.

### 5.6 Risks
- Hook/transcript formats change often (Codex docs say so). Each agent adapter is versioned with fixture tests from real (anonymised) samples; unknown fields ignored; a "degraded" badge shows if parsing fails.
- Claude `rate_limits` can be absent → hide the bar, show tokens.
- `~/.claude/sessions/*.json` is undocumented → never required.
- Antigravity IDE hooks are newest and least documented → spike in Phase 2 before promising features.

---

## 6. Pets, art and animation

### 6.1 The three launch pets (original designs)
| Agent | Pet | Look | Personality / signature move |
|---|---|---|---|
| **Claude** | **Cloudy** | **Sky-blue pixel creature** matching the Claude Code mascot's body plan (blocky body, side arms, four short legs, tall eyes) with our own blush, cloud tuft and expressions. Not a copy of Anthropic's sprite. | Thoughtful. Thinking = a tiny rotating asterisk-like sparkle above its head (our own shape, not a logo). Done = happy hop and pixel confetti. |
| **Codex** | **Puff** | A **mint-and-white cloud puff** with a little blinking terminal-cursor tuft (`_`) on top, square-ish glasses at high effort, tiny hoodie in some sets. | Hacker energy. Typing = paws on a floating mini-keyboard, `>_` sparks. Needs you = cursor tuft blinks red. |
| **Gemini / Antigravity** | **Nova** | A **four-point star sprite** with a blue → violet gradient, round face in the centre, **always floating** (antigravity!), sparkle trail. | Dreamy. Never touches the ground; drag = zero-g drift and slow spin. Done = orbit loop and starburst. |
| Default (no agent) | **Mochi** | Classic round ghost-mochi for users who only want the wellbeing pet. | |

### 6.2 Animation catalogue (every pet implements all)
Base: idle-breathe, blink (random 2–6 s), look-at-cursor (eyes only), sleep (zzz, droop), wake-stretch.
Input: type-tap (per key, alternating feet), typing-frenzy (>6 keys/s), scroll-ride up/down, pat (stroke detection: 3 back-and-forth passes → melt), poke (single click → boing), drag (spring-pendulum tilt + cloth trail, dizzy after shake), drop (squash and stretch + dust), edge-peek, taskbar walk.
Agent: thinking, reading (tiny book), searching (magnifier), running-cmd (mini terminal), writing-code (typing scene), needs-you (bell, bounce), done (celebrate), error (sweat, "uh-oh"), context-full (puffed cheeks), compaction (burp + sparkle).
Wellbeing: drink water, stretch, focus headband, break nap, eye-rest (closed eyes + 20 s ring).
Game: level-up burst, coin pickup, unbox item (rarity colour beam), full-set aura, level-50 reward.
Technique: SVG rig with named parts (body, eyes L/R, brows, mouth, blush, feet, hands, prop, aura). A small spring-physics engine drives params (squash, tilt, bob, eye-scale). State machine with priorities: user interaction > agent alert > wellbeing > agent working > idle. All timings in a single tokens file so we can tune "feel" in one place.

### 6.3 Sets & typing scenes (16 original, 4 free + 12 Pro)
Free: **Cozy Sweater, Rainy Day, Study Desk, Garden Sprout**.
Pro: Starship Cadet, Cherry Blossom, Pirate Tide, Moon Ninja, Coral Reef, Cyber City, Wizard Library, Café Barista, Dino Valley, Lantern Festival, Snow Globe Holiday, Spooky Pumpkin.
Each set = Head + Face/Hands item + Back + Friend + scene props that react to typing (e.g. Coral Reef: bubbles per key, fish dart on typing-frenzy) + full-set aura.

### 6.4 Art pipeline with Codex image generation
Codex on your PC already has image generation (`~/.codex/generated_images`).
1. **Style bible first** (one Codex run): line weight (dark brown 3 px at 256 px), palette per pet, blush colour, shadow style, lighting, "flat cel + soft inner shading", transparent background, front-facing ¾ allowed only for scenes.
2. **Character turnaround + expression sheets** per pet (neutral, happy, `^ ^`, surprised, determined, fierce, sleepy, dizzy, crying-laugh, sweat). These are **reference** for building the SVG rig, not runtime assets.
3. **Runtime raster assets** generated by Codex: accessories (each slot × set), friends, scene props, farm tiles/crops (4 growth stages each), store icons, cut-in backgrounds, app icon, splash, menu theme textures, achievement badges.
4. Post-process script (`scripts/assets/`): background removal check, trim, 2× and 1× WebP + AVIF, sprite atlas per set, colour-consistency check against palette, file naming `set/slot/item@2x.webp`.
5. Prompt templates live in `assets/prompts/*.md`, one file per batch, so results are reproducible. Every generated file is reviewed by you before it ships.
Honest limit: image models are not reliable for frame-by-frame animation consistency; that is why motion comes from the code rig and Codex supplies static layers.

### 6.5 Sound
Soft UI sfx pack (pop, boing, coin, level-up chime, bell, water gulp), ambient loops for Zen. Generated or licensed royalty-free; master volume + per-category mutes; all off in quiet mode.

---

## 7. Island (Navisle-style) spec

- **Shapes**: notch (attached to top edge, 180×32 collapsed) and floating pill. Expand target 420×150 (pages may request taller, max 420×300).
- **Motion**: spring (stiffness ~380, damping ~32) for size; content cross-fades with 60 ms stagger; corner radius animates with size; collapse on mouse-leave after 350 ms grace; no layout jump.
- **Gestures**: hover expand; wheel/trackpad or dot rail to change page; drag down >40 px from notch = detach to floating; drag to top edge = re-dock with magnetic snap; drag into side/top edge while floating = hide to bump; click bump = return; right-click menu (Hide for now, Settings, Notifications, Licence, Quit).
- **Pages**: Clock (world clocks, timezone search), Now Playing, Focus, Notes, Inbox, Clipboard, Mixer, **Agents**, **Calendar** [NEW]. Users reorder/hide pages.
- **Live activities** (collapsed): priority = agent needs you > incoming notification (4 s) > pomodoro > agent working > music. Swipe left/right on the pill to switch.
- **Media**: Windows SMTC works with Spotify, browser tabs, Apple Music, etc. — play/pause, next/prev, seek, shuffle, repeat, art. **Spotify extras** (optional connect, OAuth PKCE, no client secret in the app): like/unlike, add to queue, lyrics preview if available. macOS: AppleScript for Spotify and Music (MediaRemote is locked down on recent macOS).
- **Inbox**: requires MSIX package identity + user permission; per-app filter; click opens the source app; nothing leaves the PC.
- **Clipboard**: text, image, link, file paths; pin, search, pause; auto-skip password-manager formats (`ExcludeClipboardContentFromMonitorProcessing`) and sensitive patterns; max 200 items / 7 days default.
- **Mixer**: device switch, master dial, per-app sliders, mic mute.
- **Pet on island**: active pet sits on the island edge; when island expands, pet hops onto the corner; music page → pet bobs to the beat (simple energy from playback state, no audio capture).

---

## 8. Game design

- **XP sources** (daily caps to stop farming): agent task done +10 (cap 30/day), water +5, stretch +5, focus block +20, break taken +5, daily tasks +15 each, streak multiplier +10 %/day up to +30 %. Pats give friendship, not XP.
- **Level curve**: `xp_to_next(L) = round(100 * L^1.35)`; L50 ≈ 6–8 weeks of normal use. Level gates: farm plots, seeds, set slots, themes.
- **Coins**: earned with XP (1 coin per 2 XP) + farm sales. Store prices by rarity: Common 80, Rare 200, Epic 450, Legendary 900, Mythic 2000. Mythics are set-completion or event-only.
- **Daily tasks**: 3 per day from a pool; **weekly quests**; **achievements** (40 at launch).
- **Farm**: 3×3 → 4×4 → 5×5 plots by farm level; crops with real-time growth (sunflower 30 m … pumpkin 5 h), water boosts 20 %, well holds 6 waters refilling hourly, market buys 40 items/day, scarecrow & gnome decorations, pet wanders the farm, harvest particle burst. Painted cozy style, drag to pan.
- **Economy integrity**: all grants go through the Rust `game` module with caps and an append-only `ledger` table; cloud sync re-validates on the server with plausibility limits.

---

## 9. Data model (SQLite local, mirrored in Supabase for cloud save)

All timestamps `INTEGER` UTC ms. Display in local time.

- `profile(id, display_name, pet_main, theme, created_at, deleted_at)`
- `pet(id, kind, name, friendship, equipped_json)`
- `progress(level, xp, coins, streak_days, streak_last_day)`
- `ledger(id, kind, amount, reason, ref, created_at)` — XP/coin grants & spends, idempotent `ref`
- `item(id, slot, rarity, set_id)` catalogue; `inventory(item_id, acquired_at)`
- `farm_plot(idx, crop_id, planted_at, watered_at)`, `farm_state(level, well_water, market_sold_today)`
- `reminder(id, kind, interval_min, enabled, next_at)`; `focus_session(id, kind, started_at, ended_at, completed)`
- `note(id, title, body, checklist_json, pinned, updated_at, deleted_at)`
- `clip(id, kind, preview, blob_path, pinned, created_at)` (local only, never synced)
- `agent_session(id, agent, external_id, project, model, effort, status, started_at, ended_at, tokens_in, tokens_out, cost_usd)`
- `agent_event(id, session_id, kind, tool, created_at)` (rolling 30 days)
- `usage_snapshot(agent, window, used_pct, resets_at, captured_at)`
- `settings(key, value)`; `achievement(id, unlocked_at)`

Supabase: same shapes under `user_id`, **RLS `user_id = auth.uid()`** on every table, `purchase(id, provider, provider_ref UNIQUE, sku, status)` for idempotent payments, soft-delete + anonymise on account deletion, Edge Functions rate-limited, assets in **private** bucket via signed URLs. Clipboard, inbox and agent events never leave the device.

---

## 10. Repo layout

```
CLOUDY/
  apps/
    desktop/                 Tauri app
      src/                   React UI (windows: pet, island, menu, home, cutin, splash)
      src-tauri/             Rust core (modules per §4)
    site/                    Next.js landing, waitlist, FAQ, changelog
  crates/
    cloudy-hook/             tiny hook forwarder binary
    agent-adapters/          claude, codex, gemini, antigravity parsers (+ fixtures)
  packages/
    pet-rig/                 SVG rig, physics, state machine, animation tokens
    ui/                      shared components, themes
    shared/                  types, XP/economy math (used by app + server)
  assets/
    prompts/                 Codex image-gen prompt batches
    raw/                     generated originals (git-lfs)
    dist/                    processed WebP/AVIF atlases
  supabase/                  migrations, RLS, edge functions
  docs/                      this plan, ADRs, style bible
```

---

## 11. Delivery phases

Each phase ends with a demo you can run and a checklist that must pass (lint, typecheck, tests, build output pasted in the report).

| Phase | Scope | Exit criteria |
|---|---|---|
| **0. Foundations** (≈1 wk) | Monorepo, Tauri 2 + React shell, CI, splash, tray, single-instance, settings store, theme tokens (10 themes), logging | App launches <1.5 s, tray works, themes switch live |
| **1. Pet MVP** (≈2 wks) | Mochi + Cloudy SVG rig, idle/blink/sleep, drag physics, pat, poke, taskbar perch, click-through hitbox, raw-input typing + scroll, edge peek, reduced motion | 60 fps, <80 MB idle, click-through verified on 2 monitors + scaled DPI |
| **2. Agent bridge** (≈2–3 wks) | `cloudy-hook`, localhost bridge, hook installer/uninstaller with backup, Claude + Codex adapters, file tailers, effort intensity, session state machine, done/needs-you alerts, usage + sessions hover cards. Spike: Gemini CLI + Antigravity | Real Claude and Codex sessions drive the pet end-to-end; your existing `impeccable` hooks still work; uninstall leaves configs byte-identical to backup |
| **3. Island** (≈3 wks) | Notch/floating window, morph animations, clock, now playing (SMTC), focus/zen, notes, mixer, clipboard, inbox (MSIX), agents page with **approve from island**, live-activity pill, edge hide bump, right-click menu | All Navisle gestures from the videos reproduced; permission round-trip works with Allow/Deny/timeout |
| **4. Wellbeing** (≈1 wk) | Water/stretch/eye/posture reminders, pomodoro, timers, remind-me, cut-in overlay, away/full-screen pause | Reminders survive sleep/restart; no spam after wake |
| **5. Game layer** (≈3 wks) | XP/levels/coins ledger, daily tasks, streaks, achievements, Store UI with rarity reveal, 4 free sets, Codex+Gemini pets (Puff, Nova), level-50 reward | Economy unit tests; store purchase idempotent |
| **6. Art production** (parallel from Phase 1) | Style bible, Codex batches for 16 sets, farm, icons, cut-ins; post-process pipeline | Every asset approved by you; atlas size budget met |
| **7. Farm** (≈2 wks) | Farm window, plots, crops, well, market, decorations, pet wandering | Growth correct across restarts/timezones |
| **8. Accounts & Pro** (≈2 wks) | Supabase auth, cloud save, Polar/Paddle checkout, licence activation (2 PCs), restore purchase, account deletion | RLS tests; duplicate webhook → single grant; offline grace |
| **9. Polish & launch** (≈2 wks) | Onboarding, FAQ, bug report, localisation (EN/FIL), accessibility, perf pass, signing, Store listing, updater, landing site + waitlist | Fresh-PC install test, 24 h soak test with no leaks |
| **10. macOS** (after Windows launch) | Port native modules (CGEventTap, AppleScript media, CoreAudio mixer limited), notarisation | |

Rough total: ~5 months for one developer working with agents on the full scope. A minimal "pet + Claude/Codex + island basics" beta is reachable in ~6–7 weeks (Phases 0–3 trimmed).

---

## 12. Testing strategy
- Agent adapters: fixture JSONL/hook payloads per agent version; property tests for partial lines and truncated files.
- Hook installer: golden-file tests (merge, idempotent re-install, uninstall restores exact bytes, malformed user config refused safely).
- Game: deterministic economy tests (caps, streak rollover across timezones/DST, ledger idempotency).
- UI: component tests for island pages and store; Playwright visual snapshots per theme.
- Native: manual matrix — Win10/Win11, 100/125/150/200 % scaling, taskbar positions, auto-hide, 1–3 monitors, full-screen game, RDP.
- Perf: automated idle RAM/CPU check in CI on a Windows runner (fail above budget).

## 13. Security & privacy checklist
- Bridge: loopback only, random port, 256-bit token file with user-only ACL, request size limits, rate limit.
- No prompt/response/file content stored or sent; key identities never captured.
- Clipboard and notifications local-only; clear-all button; excluded apps list.
- Secrets: Supabase anon key only in the client; service keys only in Edge Functions; Spotify via PKCE.
- Signed binaries; updater signature verification; CSP locked in Tauri.
- Telemetry opt-in, anonymous, documented in privacy page.

## 14. Monetisation (suggestion)
- **Free**: Mochi + agent-matched pet, all agent features, island core pages, reminders, pomodoro, XP to level 50, 4 sets, 6 themes.
- **Pro (one-time, ~USD 7.99 / PHP 449)**: all 16 sets, store, farm, extra themes, cloud save, usage card history, calendar page.
- Coins are earned only, never sold at launch (keeps it wholesome; avoids loot-box rules).

## 15. Decisions I need from you
1. ~~Scope tier~~ — **hardened chosen 2026-11-30.** Options were: minimal (pet + Claude/Codex + clock/music island, ~6–7 wks), **balanced (recommended: Phases 0–5 + 9, ~3 months)**, or hardened (everything incl. farm, accounts, payments, macOS, ~5–6 months).
2. ~~App name~~ — **Cloudy** confirmed.
3. ~~Pet designs~~ — approved: Cloudy (Claude), Puff (Codex), Nova (Gemini).
4. Payment provider: Polar (simplest) vs Paddle.
5. Distribution: Microsoft Store + direct installer (recommended, needed for Inbox) vs direct only.
