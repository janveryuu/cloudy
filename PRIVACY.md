# Cloudy privacy policy

_Last updated: 5 December 2026_

Cloudy is a free desktop companion. It's built to count, not read.

## What Cloudy never collects
- Your prompts, agent replies, code or file contents.
- Which keys you press. With "Type along" turned on, Cloudy counts key presses and scroll amount only.
- Analytics or tracking of any kind. Cloudy has no telemetry and no ads.

## What stays on your PC
Level, coins, wardrobe, farm, settings, notes, clipboard history (kept up to 7 days, and you can clear it any time), counts of agent events, and a log file with names and folders removed. All of it is in Cloudy's app data folder, and you can delete it from **Menu → Data & privacy**.

## If you sign in (optional)
Signing in with GitHub or Google keeps your level, coins, wardrobe, farm and settings in a cloud save hosted on Supabase, protected so only your account can read it. We receive your account ID, email and display name from the provider. Notes, clipboard history and agent activity are never uploaded. **Delete account** (Menu → Data & privacy) removes your account and cloud save right away.

## If you sync with a folder instead (optional)
No account needed. Folder sync writes your level, coins, wardrobe, farm and settings to a file called `cloudy-sync.json` in a folder you choose, usually one that OneDrive, Google Drive or Dropbox already syncs. That file is covered by your cloud drive's own terms; Cloudy never sees it anywhere else. Notes, clipboard history and agent activity are never written there. **Stop syncing** (Menu → Data & privacy) stops it; delete the file to remove it.

## Bug reports
A bug report is created only when you ask. You see the full text first, with your name, folders and keys removed, and you choose whether to copy it or post it on GitHub.

## Agent connections
To follow your coding agents, Cloudy adds small hook entries to their settings files (for example `~/.claude/settings.json`). It keeps a backup and puts the file back exactly as it was when you disconnect.

## Contact
Open an issue on Cloudy's GitHub repository.
