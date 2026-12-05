# Microsoft Store listing (draft)

**Name:** Cloudy
**Category:** Productivity · Subcategory: Developer tools
**Price:** Free
**Privacy policy URL:** link to `PRIVACY.md` on GitHub

## Short description (≤ 100 chars)
Cute desktop pets that follow your AI coding agents, plus a notch hub for focus and music.

## Description
Cloudy lives on your taskbar and keeps you company while you work.

• Pets that follow your agents: Cloudy for Claude Code, Puff for Codex, Nova for Gemini. See at a glance when an agent is working, needs you, or is done.
• Approve agent permission prompts from the island at the top of your screen.
• See how much of your Claude and Codex limits are left.
• A notch island with clock, music controls, focus timer, notes, clipboard history and a volume mixer.
• Gentle water, stretch and eye-rest reminders that pause while you're away.
• Earn coins, dress up your pet, and grow a cozy farm.
• Private by design: Cloudy counts, it never reads your prompts, code or keys.
• Free. No ads, no tracking. English and Filipino.

## Features (Store bullet list)
1. Pets that react to Claude Code, Codex and Gemini
2. Allow or deny agent permissions from the island
3. Usage limits at a glance
4. Focus timer, notes, clipboard and music in one hub
5. Wellbeing reminders that respect full-screen apps
6. Wardrobe, quests and a farm, all free

## Screenshots to capture (1920×1080, light + dark)
1. Pet on taskbar with the hover usage cards open
2. Island with an agent permission prompt
3. Menu with today's tasks
4. Rewards & store with try-on
5. Farm window

## Restricted capability notes for certification
- `runFullTrust`: desktop app (Tauri/WebView2).
- `unvirtualizedResources`: Cloudy writes hook entries to `~/.claude`, `~/.codex`, `~/.gemini` and a bridge file in `%APPDATA%\Cloudy` that the agent CLIs must read.
