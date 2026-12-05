# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(Desktop app rendered in system WebViews via Tauri 2. Windows 10/11 first, macOS later. Design language is our own, not native WinUI.)

## Stack

Confirmed by user (hardened tier): Tauri 2 (Rust core) + React 19 + TypeScript + Vite + Tailwind CSS v4 + Motion. Pets are a procedural SVG rig animated in code. Local SQLite; Supabase (free tier) for optional accounts and cloud save. **Cloudy is free: no payments, no licences.** pnpm + Turborepo monorepo. Full detail: `docs/MASTER_PLAN.md`.

## Users

Primary: developers who run AI coding agents (Claude Code, Codex, Gemini CLI / Antigravity) daily on Windows. They kick off long agent runs, switch to other work, and need to know at a glance when an agent is working, needs them, or is done, plus how much of their usage limit is left. They spend long hours at the desk and benefit from water, stretch and focus nudges.
Secondary: anyone who wants a cute desktop companion with wellbeing reminders and a notch-style hub; agent features stay opt-in for them.

## Product Purpose

Cloudy is a desktop companion: AI-agent pets that live on the taskbar and react to your typing, scrolling, pats, and to your agents' live state and effort level, combined with a Dynamic-Island-style notch hub (clock, music, focus, notes, inbox, clipboard, mixer, agents). Success: users keep it running all day, every day, and it saves them from checking terminals and from burning out.

## Positioning

The only companion that (1) gives each coding agent its own pet driven by real hook and session data, including live effort level and 5-hour/weekly limit %, (2) lets you allow/deny agent permission prompts from the island, and (3) joins a game layer (XP, store, sets, farm) to a productivity notch hub. Wispy and Navisle each cover half; Cloudy covers both plus Gemini/Antigravity.

## Operating Context

- Runs always-on-top and transparent on the desktop, alongside terminals, IDEs, browsers and full-screen apps; it must get out of the way (click-through, quiet in full-screen/presenting).
- Agent data comes from local hooks and session files: `~/.claude`, `~/.codex`, `~/.gemini`, `.agents/hooks.json`.
- Used in glances (1–3 s) many times an hour; deeper sessions only in Store, Farm, Settings.

## Capabilities and Constraints

- Pets: Cloudy (Claude), Puff (Codex), Nova (Gemini/Antigravity), Mochi (default, no agent).
- Privacy: never store or send prompts, replies, file contents or which keys are pressed; only counts and event types.
- Performance budget (release build, measured 2026-12-05 with scripts/perf-check.ps1): under 220 MB RAM and 5% total CPU while an agent works; 2 web views when idle; pet draws at 60 fps while dragged, 30 fps while working, 20 fps resting (Battery saver halves these).
- Game: 50 levels + prestige, coins, rarities Common/Rare/Epic/Legendary/Mythic, 16 sets, farm, 10 menu themes.
- Free for everyone, and USD 0 to run (decided 2026-12-05). macOS parked (Apple's notarisation fee).

## Brand Commitments

- Name: **Cloudy**. Claude pet is also named **Cloudy**.
- Claude pet look (user decision): close to Anthropic's Claude Code mascot body plan (blocky pixel body, side arms, short legs, tall eyes) but **blue**, with our own details (blush, cloud tuft, our expressions). Not a pixel copy of their sprite.
- Never use Anthropic, OpenAI or Google logos on pets or UI art.
- Original art only; feature ideas from Wispy and Navisle, never their art, names or set names.
- Voice: warm, playful, plain language; cute but never babyish in data views.

## Evidence on Hand

- Reference recordings and screenshots analysed in `docs/MASTER_PLAN.md` §1 (Wispy, Navisle).
- No testimonials, users, benchmarks or press yet; do not fabricate any.

## Product Principles

1. Glance first: every state readable in under two seconds from the pet or the island pill.
2. Never in the way: click-through by default, silent in full-screen, no nagging after you return.
3. Privacy by construction: counts, not content.
4. Delight earns retention: every interaction has a reaction, every reaction feels physical.
5. Agents never wait on Cloudy: hooks fail open and fast.

## Accessibility & Inclusion

Reduced-motion mode (pets still react, without bounce or shake), high-contrast theme, sounds optional, all island and menu actions keyboard reachable, text meets WCAG AA contrast in every theme.
