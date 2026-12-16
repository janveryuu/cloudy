# Island v7: calm pill, real notch, album + lyrics, new icons, Explorer drops

Scope: **hardened** (user, 2026-12-16). Branch `feat/island-v7`, worktree `../CLOUDY-v7`, base `origin/main` (cd22982).

## 1. Calm resting pill
Today the resting pill crams pet + weekday + time (truncated "Wed 9:18 …") + weather + CPU/RAM.
New resting layout, three slots like the reference:

| left | centre | right |
| --- | --- | --- |
| green status ring | time only (`9:18`) | weather glyph + temperature |

- Ring: hollow green ring (`#30d158`), a slow breathe. It is a real status light: green = all quiet. It never shows text.
- Time: hours:minutes in the user's 12/24 h format, no weekday, never truncated (`tabular-nums`, `shrink-0`).
- Weather: small glyph + `81°`. No forecast yet → the slot stays empty, layout does not jump.
- Pet, weekday and CPU/RAM leave the resting pill. Agents, focus, music and popups keep their own pills.
- Pill size: 200 × 34, symmetric padding so the time sits in the true centre.

## 2. A real notch shape
The notch stops being a rounded rectangle. In notch mode it gets:
- **Shoulders**: two concave fillets where it meets the top edge (the reference's flared top corners), drawn as radial-gradient corner pieces in the island's own colour, so they match every skin (matte/satin; glass uses the solid tint).
- Softer, deeper bottom corners (radius ≈ 42 % of height, capped), and a faint inner top highlight + soft drop shadow so it reads as a physical cut-out.
- Shoulders scale with the shape (open, live, hidden bump) and fold away in floating mode, where the island is a free capsule.
- Content gets its own clipping layer, so shoulders can sit outside the shape without breaking clipping or the hitbox.

## 3. Music: album art + lyrics
While music plays the pill shows **album art on the left** (26 px, rounded) and **the current lyric line beside it**, rolling up line by line; small EQ bars on the right.
- No synced lyrics (or lyrics off / undecided): title · artist in the same slot.
- Pill width grows to fit (420 → 440) only while a lyric is shown.
- Art missing: a music-note tile instead of a grey block.
- Lyrics stay opt-in (LRCLIB privacy choice from v6); the Now Playing page already asks once.

## 4. New Cloudy icon everywhere
Source: `Cloudy-Icons.zip` (user supplied).
- `apps/desktop/src-tauri/icons/*` → replaced with `platforms/*` (exe, window, tray, installer, MSI, NSIS all read these).
- MSIX: `Square*`/`StoreLogo` copy from icons (unchanged script); `Wide310x150Logo.png` regenerated from the new 1024 px master.
- Favicon for every Cloudy web page: `apps/desktop/public/favicon.ico`, `favicon-32.png`, `apple-touch-icon.png`, linked from `index.html`.
- `assets/brand/`: old `icon.png` / `icon.svg` removed; new master `cloudy-icon-1024.png` + `Cloudy-Icons/` (web, iOS, Android sets) kept as the brand source.
- Verify: `icon.ico` holds 16–256 px; release build embeds it (checked from the built exe).

## 5. Shelf: drop files from File Explorer
Root cause (reproduced with a real OLE drag: effect `None`, no events in the page):
wry registers its drop target once, on the webview's child windows that exist at build time.
WebView2 later rebuilds its browser-side windows (renderer restart, reload), and the new ones
carry no target, so Explorer's drop dies on them. Cloudy Home still had its original windows,
which is why drops worked there and not on the island.

Fix:
- `island_drop.rs`: the core keeps its own OLE drop target registered on every window inside
  the island (checked every 2 s, on page load, and when a drag heads for the island) and sends
  `island://drop` (`enter` / `leave` / `drop` with paths). CF_HDROP, with the shell item array
  as fallback for 260+ character paths; paths de-duplicated and capped at 64.
- The page listens to both that and the webview's own drop events; the shelf ignores repeats.
- The shelf shows "Drag files here from File Explorer" when empty, and a "Let go to add N files"
  cover while a drag hovers. Paths only, nothing is copied or moved.
- Hook repair is skipped for any identifier but `app.cloudy.desktop`, so a side-by-side test
  build can never repoint the agents' hooks.

Verified: real drag (WinForms `DoDragDrop` + synthetic input) onto a test build: effect `Copy`,
`enter` + `drop` events, file on the shelf; again after reloading the island page.

## Status
Built 2026-12-16.

## Proof before done
- `pnpm -C apps/desktop typecheck`, `lint`, `test`; `cargo clippy` + `cargo test` in `src-tauri`.
- CDP screenshots of: resting pill, notch shoulders (onyx + porcelain), music pill with lyric, open shelf drop state.
- Real drag-and-drop test result pasted in the PR.

## Ship
Commit on `feat/island-v7`, push, PR to `main`, merge once checks pass (user approved merge in the request).
