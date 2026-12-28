# Light Cloudy: 50-100 MB while resting

Status: proposed 2026-12-28, waiting for approval. Nothing here is built except the measuring prototypes.

## Goal

| State | Today | Target |
|---|---:|---:|
| Resting: pet, island pill and dock on screen | about 320-360 MB | **50-100 MB** |
| A panel, menu or Home open | more than resting | resting plus the browser engine, given back about 30 s after closing |
| CPU, nobody touching the PC | 2-2.5% | under 1% |
| CPU, mouse moving | 2-6% in the scripted test | under 2% |

RAM means private working set across all of Cloudy's processes. The CPU figures are shares of this 12-thread PC, so a low-end PC shows higher ones.

## Where the memory goes

Live app, dock hidden, 322 MB in total:

| Part | MB |
|---|---:|
| Four page processes (pet, island, dock, genie) | 181 |
| Graphics process | 72 |
| Browser main process | 29 |
| Browser helpers (network, audio, storage, crash) | 14 |
| Cloudy's own core and watchdog | 26 |

Cloudy's own page data is only 2-12 MB per window. Over 90% of the total is the WebView2 browser engine, so trimming our JavaScript further cannot reach 100 MB.

## What the prototypes showed

Measured on this PC, one run each.

| Prototype | RAM |
|---|---:|
| WebView2 with one almost empty page | 80 MB |
| The same without graphics acceleration | 51 MB |
| **Cloudy's real pet with no browser** (QuickJS and Direct2D) | **10-11 MB** |

The pet's drawing code is plain functions without browser features, so it ran unchanged in a tiny JavaScript engine and drew the same pet. The effort glow was drawn flat because the prototype skips gradients.

The weak spot is speed. Resting took 4.4 ms a frame (0.3% CPU at 10 fps). Typing took 18 ms a frame (1.8% CPU at 20 fps), which is too slow for a low-end PC. Phase 1 has to fix that.

## Options

| | A. One browser page | B. Native while resting (recommended) | C. Everything native |
|---|---|---|---|
| How | Pet, island and dock share a single page | The three always-visible parts are native. The browser starts only for panels, menus and Home | No browser at all |
| Resting | about 130-170 MB (estimate) | **about 50-90 MB (estimate)** | about 40-80 MB (estimate) |
| Home open | about 200 MB or more | about 200 MB or more | about 80-120 MB |
| Reaches the goal | No | Yes, while resting | Yes, always |
| Cost | Small | Large | Very large: every screen rewritten |
| Main risk | One crash takes down all three | First open of a panel is slower | Losing the current look |

B gets nearly all of the benefit, because Cloudy rests most of the day. It keeps Home, the Store, the farm and the island pages as they are.

How B adds up: core 25 MB, pet 10 MB, then an allowance of 15-55 MB for the island, dock, icons, fonts and glass. That allowance is an estimate until phases 2 and 3 measure it.

## Phases for option B

Each phase ships by itself behind a setting, so the current version stays one switch away. A phase that misses its gate stops the work for a decision.

**0. Constant CPU.** Slow the endless island animations and limit pointer updates. Done and installed, see `WINDOWS_PERFORMANCE.md`.

**1. Native pet.** Same pet code, drawn by Direct2D in a small window. Add gradients, text, auras, friends and items. Cards on hover still open as a page.
- Speed: draw the keyboard and other still parts once, reuse shapes between frames, and move the slowest parts into Rust if needed.
- Gate: picture matches the current pet for all 8 looks, every action and all 61 items. Under 6 ms a frame while typing, and under 15 MB.

**2. Native resting island.** Clock, weather, music and lyrics, agent status, focus timer and small popups. Opening it grows the native shape at once and fades the page in when ready.
- Gate: every resting state matches. The shape responds within 50 ms. A first open shows its page within 1 second.

**3. Native dock.** Bar, icons, magnification, auto-hide, drag, badges, Start pet, widgets, all four sides and several monitors. Menus stay pages. This is the largest phase.
- Glass is the open question. Try the capture with a small CPU blur first, because a graphics device may cost tens of MB. Matte themes do not need either.
- Gate: a full dock checklist, taskbar recovery after a crash, and glass that looks right to the owner.

**4. Let the browser go.** Close WebView2 completely about 30 s after the last page closes. Start it early when the pointer heads for the island. Make the genie effect native or start it on demand.
- Gate: **resting at 100 MB or less**, no browser processes left, and 50 open and close cycles without growth.

**5. Low-end pass.** Test on a real 4 GB or dual-core PC, on battery, with a 24-hour run and the scripted mouse test.
- Gate: resting under 2% CPU on that PC and memory growth under 10%.

Memory falls a little after phases 1 and 2 and drops sharply after phase 4, because the browser stays loaded until the last always-visible page is gone.

## What gets worse

- The first time a panel or Home opens after a quiet spell, the browser has to start. Expect up to about a second; phase 4 hides part of it.
- Changes to the pet, resting island or dock need native work instead of only web work.
- Screen readers get the pet, island and dock from the page today. The native versions need their own accessibility support (UI Automation).

## Decisions needed

1. Option A, B or C. Recommended: B.
2. Whether a slower first open is acceptable in exchange for the memory. Option B depends on it.
3. A low-end PC to test on, or a clear note that this was never tested on one.
