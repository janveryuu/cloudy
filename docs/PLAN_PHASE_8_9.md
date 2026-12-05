# Cloudy — Implementation plan for Phases 8 and 9

> Date: 2026-12-05. Status: **plan only, waiting for approval.**
> Update 2026-12-05: a folder-sync version (Option A) was built, then removed at the owner's request; sync is Supabase sign-in only.
> Decided 2026-12-05: **8.3 = Option B (Supabase accounts, GitHub/Google sign-in)**; **public GitHub repo** for updater and bug reports.
> Rule for this plan: **Cloudy is free and costs you USD 0 to run.** No payments, no licences, no paid services. No landing page yet.

## What I checked in the code first

- **No Pro gating exists.** Store items unlock with coins and levels you earn in the app. Nothing calls a payment or licence. Making Cloudy free means removing the old *plans*, not code.
- `supabase/migrations/20261201000000_cloud_save.sql` has `profiles`, `saves` and **`purchases`**. The purchases table goes.
- All progress lives in local SQLite (`store.rs`, `farm.rs`): settings, notes, clips, progress, ledger, quests, inventory, farm.
- Missing today: updater, log file, crash capture, FAQ/help, bug report, language switch, data export/reset, privacy page. The repo has **no git remote**, and the updater and bug reports both need one.
- Onboarding exists (`WelcomeWindow.tsx`: pet → typing → agents → done).
- Your PC runs **Windows 11 Home**, so Windows Sandbox isn't available for clean-install tests. I use a second local user account plus a CI runner instead.

---

## Phase 8 — "Free forever" + your data on every PC (was "Accounts & Pro")

### 8.1 Remove payments and licences (≈0.5 day)
- New migration that drops `public.purchases`, plus a matching cleanup of `provider` and `msstore` references.
- Update `PRODUCT.md` and `MASTER_PLAN.md` §14: "Free. Every pet, set, theme and the farm. Coins are earned, never sold."
- **Licence activation is replaced by nothing.** With no paid tier there's nothing to unlock, so there's no activation, no key and no 2-PC limit. "Restore purchase" becomes **"Bring my progress to this PC"** (8.3).

### 8.2 Backup and restore file (≈1.5 days) — always included
- Menu → **Data & privacy** → *Export backup* writes one `cloudy-backup-YYYY-MM-DD.cloudy` file (versioned JSON with a checksum) containing game, farm, wardrobe, settings and notes.
- The file never contains clipboard history, agent events or hook tokens (privacy rule).
- *Import backup*: checks the version and checksum, shows a preview (level, coins, farm level, date), then asks for confirmation before replacing anything. Before it imports, it makes an automatic safety copy of your current data.
- Automatic weekly local backup, keeping the last 4 in `%APPDATA%\Cloudy\backups`.
- Rust unit tests: round trip, corrupt file refused, newer-version file refused with a friendly message, and no clipboard or agent data in the export.

### 8.3 Sync between PCs — **you choose one** (see decisions)
**Option A — Sync folder (recommended). USD 0, no server, no accounts, ≈2.5 days.**
- You pick a folder that OneDrive, Google Drive or Dropbox already syncs. Cloudy writes `cloudy-sync.json` there, with each item stamped with a version, device ID and UTC time.
- On start and every 10 minutes, Cloudy merges: the newer version wins for each slot. The coin ledger merges by entry ID, so coins are never lost or duplicated. Farm timers stay in UTC, so they're correct across PCs and timezones.
- A conflict shows a small card ("This PC: level 12 · Other PC: level 14. Keep which?"), never a silent overwrite.
- Nothing to secure, rate-limit or keep alive. Your data stays in your own cloud drive.

**Option B — Cloudy accounts on Supabase free tier. USD 0, ≈8 days.**
- Sign in with **GitHub or Google only**. Email/password login would need a custom email sender and a domain, and a domain costs money. Without passwords, there's no password-reset flow to build.
- Uses the existing `profiles` and `saves` tables and RLS (`user_id = auth.uid()`), plus the version guard that's already written. Tokens are stored in Windows Credential Manager, not in files.
- Delete account: an Edge Function anonymises the profile and deletes the saves. Rate limiting is per-user, in Postgres.
- RLS tests: user A can't read or write user B's rows. A stale save is rejected.
- **Catch:** free projects pause after about 7 days without traffic, and you'd have to un-pause in the dashboard. It's also a live service you'd maintain forever.

**Option C — Backup file only (8.2), no sync. ≈0 extra days.**

### Phase 8 exit checks
- Export from PC 1 → import on a fresh user account restores level, coins, wardrobe and farm exactly.
- (A) Two PCs on one OneDrive folder converge with no lost coins. Edits on both PCs produce the conflict card.
- (B) RLS test suite passes. Account deletion leaves no saves.
- Lint, typecheck, tests and build output pasted in the report.

---

## Phase 9 — Polish & launch (improved; no landing page)

### 9.1 Onboarding 2.0 (≈1.5 days)
- New steps added to the existing flow: **Privacy promise** ("Cloudy counts, it never reads": no prompts, keystrokes or file content); **Pick your nudges** (water, stretch, eyes, each with a sensible default); **Start with Windows** (on by default, easy to turn off).
- The current step is saved, so quitting mid-onboarding resumes where you left off. A "Skip for now" link is on every step.
- Agent step: detects which of Claude Code, Codex and Gemini are installed and offers to connect only those.

### 9.2 Help & FAQ inside the app (≈1.5 days)
- Menu → **Help**: a searchable FAQ (about 20 questions, bundled and offline). Covers why the pet doesn't react to an agent, how to disconnect hooks, whether Cloudy reads your code, how to move progress to a new PC, how to hide during games, uninstalling cleanly, and similar.
- "Show me" buttons that jump to the relevant setting.

### 9.3 Diagnostics, crash capture, bug report (≈2 days) — all free, no servers
- Rotating log file (`tauri-plugin-log`, 5 × 1 MB) with redaction of user names, paths and tokens. Release builds have no console output.
- Panic hook writes `last-crash.txt`. On the next launch: "Cloudy closed unexpectedly last time. Report it?"
- **Report a bug**: builds a redacted diagnostics text (version, Windows build, DPI, monitors, connected agents, last 200 log lines). It shows the text to you first, then either copies it or opens a **prefilled GitHub issue** (needs the repo on GitHub).
- No telemetry at all. That's simpler, private, and avoids needing a privacy-policy section for analytics.

### 9.4 Data & privacy page (≈1 day)
- Export/import backup (8.2), clear clipboard history, reset game progress (type "RESET" to confirm), disconnect all agent hooks (uses the existing uninstaller), and delete all Cloudy data.
- "What Cloudy stores" list in plain language.

### 9.5 English + Filipino (≈3 days)
- A small typed dictionary in `src/lib/i18n` with no library, where a missing translation is a type error. Rust-side strings (tray, notifications, reminders) use the same keys.
- Language picker in the menu. It defaults to your Windows language and falls back to English.
- Every window gets an overflow check, since Filipino strings run about 30% longer.

### 9.6 Accessibility pass (≈1.5 days)
- Keyboard navigation and visible focus in Menu, Store, Farm, Island and Welcome. Screen-reader labels on every icon button.
- Contrast check on all 10 themes, with failing colours fixed. Reduced-motion is honoured everywhere, including the farm and cut-ins.

### 9.7 Premium-standards audit (≈1.5 days)
- Skeleton loaders in place of spinners in Store, Farm and Island pages. Every button has pressed, loading, disabled and done states. Buy, sell and claim buttons lock after the first tap.
- Friendly error messages instead of raw ones. No stray `console.*` calls. Timestamps stored in UTC and shown in local time (re-verified).

### 9.8 Performance + soak (≈2 days)
- Script that samples idle RAM and CPU for 10 minutes against the budget (<80 MB, <0.5% CPU). Fix anything over budget.
- 24-hour soak script: logs memory every minute and fails if it grows more than 10%. Covers sleep/wake and monitor plug/unplug by hand.

### 9.9 Auto-updater (≈1.5 days) — free
- `tauri-plugin-updater`, signed with a free minisign key pair. The private key is stored only as a GitHub secret, never in the repo.
- Releases hosted on **GitHub Releases** (free). Cloudy checks quietly once a day and asks before installing.
- Store (MSIX) builds turn the updater off, because the Store updates them.
- **Needs:** a GitHub repo. A *public* repo is simplest, because a private repo needs a token in the app, and that would be a leak.

### 9.10 Signing and distribution (≈1.5 days) — free path
- **Microsoft Store**: free for individuals, and the Store signs the MSIX, so there's no SmartScreen warning. MSIX packaging already exists. I'd write the Store listing text, capture 5 screenshots from the app, and add a short `PRIVACY.md` (the Store requires a privacy-policy link, and a GitHub file link works, so no website is needed).
- **Direct installer (.exe)** on GitHub Releases stays **unsigned**, because every signing certificate costs money. Users see a "Windows protected your PC → More info → Run anyway" screen. Free exception: SignPath Foundation signs for free **if the repo is open source**.
- Release workflow: pushing a tag `v*` in GitHub Actions builds, signs the updater files, and drafts the release (free minutes).

### 9.11 Clean-install test (≈1 day)
- New local Windows user → install from the Store build and the .exe → onboarding → connect Claude → done alert → uninstall leaves no hooks behind (byte-identical config check, which already exists).
- The same install smoke test runs on the GitHub Actions Windows runner.

### Phase 9 exit checks
Clean-user install passes; the 24-hour soak passes; the idle budget is met; FIL has no overflow; contrast passes on all themes; the updater installs a test release end to end; lint, typecheck, tests and build output are pasted in the report.

---

## Not in this plan
- Landing page or website (later, as you asked).
- **Phase 10 macOS:** it needs a Mac, and Apple charges USD 99/year to notarise apps, which breaks the USD 0 rule. I'd keep it parked.

## Estimate
| | Option A | Option B | Option C |
|---|---|---|---|
| Phase 8 | ≈4.5 days | ≈10 days | ≈2 days |
| Phase 9 | ≈18 days | ≈18 days | ≈18 days |

Order of work: 8.1 → 8.2 → 8.3 → 9.3 → 9.4 → 9.1 → 9.2 → 9.5 → 9.6 → 9.7 → 9.8 → 9.9 → 9.10 → 9.11. Each step is a separate commit with test output.
