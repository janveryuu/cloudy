# Windows performance implementation plan

The installed 0.0.2 process group showed 15.7% CPU and 700.5 MB in Task Manager. Two short live samples reached 21.81% and 10.41% CPU. These readings include real activity. They are not a controlled idle baseline.

1. Fix measurement first. Follow the main process and its descendants, exclude other installations, distinguish resident private memory from committed memory, and account for process turnover. Keep the existing 5% CPU and 220 MiB private commit budgets visible.
2. Compare a release build with the same window mix before and after each change. Use an isolated profile, synthetic settings, an in-memory database and no shell replacement, startup registration, account connection or agent hooks.
3. Reduce idle work. Load only the window's code, cap background drawing, suspend hidden work and avoid repeated GPU uploads of unchanged glass. Preserve fast feedback for direct interaction.
4. Reduce resident memory. Share the accelerated WebView2 environment, preserve old profile settings through a one-time handoff, create menus on demand and bound snapshot memory. Check both first open and subsequent opens.
5. Exercise automatic, smooth and saver policies. Compare visible glass, Home open, Home closed, hidden windows, repeated reopen cycles and a sustained run. Check for retained processes, missing content and steady memory growth.
6. Run desktop and pet tests, TypeScript, lint, Rust tests and the release build. Report actual results, including missed budgets. Keep the installed version unchanged pending an explicit install decision.

A physical low-end Windows PC and an all-day run remain separate validation milestones. A saver-mode measurement on this PC cannot establish performance on every device.

## What changed

- Startup, the pet, island, Home, menus and dock use the existing accelerated dock profile. On upgrade the splash can open the legacy profile once to transfer the position, themes and any remaining island settings. Existing values win. No old profile is deleted.
- Windows import their own code. The dock menu loads on first use. Hidden menus are released after roughly 30–40 seconds. A later open may take longer. The genie overlay stays warm while enabled to avoid dropping the first animation.
- The pet canvas has a slower resting cadence in Auto. Input interrupts its timer. The dock's miniature pet uses the same canvas and stops when tucked away. Smooth keeps the higher animation budget.
- Glass adapts to static content, skips duplicate uploads and stops sampling in Battery saver. Windows checks native visibility before reading a screen strip. Battery saver also disables the genie animation. The remaining snapshot cache is capped at 32 MiB and eight entries. The maximum snapshot side is 2048 pixels.
- Each window shares its settings subscription. The core reads the preferences in one SQLite query and exposes only whitelisted keys.
- The benchmark rejects an ambiguous process root, follows children even when their parents appear later in the snapshot, and avoids negative CPU deltas on child exit. Very short-lived children between samples can still be missed.

## Windows comparison on 2026-12-28

Windows release builds used the 0.0.2 source from a40bcdf and the performance branch. A disposable harness used the same pet, matte island, single visible dock, warm genie overlay and fresh in-memory preferences. It ran without shell replacement, agent bridge, account syncing, clipboard collection or startup registration. The installed copy stayed separate. The test used 12 logical CPUs. The machine was also used for development, so short samples vary. These results measure the UI workload and cannot predict the total for a real session with active agents.

RAM means private working set in MiB. Commit is private bytes in MiB, including pages outside physical RAM. CPU is a percentage of the whole machine. Each phase settled for four seconds before five to eight samples at roughly two-second intervals. The order below was identical for both builds.

| Scenario | CPU before | CPU after | RAM before | RAM after | Commit before | Commit after | Processes before → after |
|---|---:|---:|---:|---:|---:|---:|---:|
| Visible glass dock | 8.28% | 4.67% | 308.4 | 210.9 | 423.9 | 294.5 | 15 → 9 |
| Home open | 9.36% | 5.60% | 453.1 | 326.1 | 590.7 | 422.2 | 16 → 10 |
| Home closed | 7.07% | 4.69% | 369.3 | 228.0 | 487.6 | 310.9 | 15 → 9 |
| Oat dock | 4.76% | 4.02% | 390.2 | 240.2 | 512.9 | 323.0 | 15 → 9 |
| Glass restored | 8.72% | 5.36% | 401.0 | 262.8 | 522.6 | 346.1 | 15 → 9 |
| Windows hidden | 6.67% | 3.31% | 375.6 | 248.7 | 498.2 | 331.8 | 15 → 9 |
| Windows reshown | 13.28% | 6.11% | 358.2 | 240.4 | 480.9 | 323.0 | 15 → 9 |
| Battery saver | 8.13% | 1.69% | 338.2 | 253.8 | 479.1 | 336.0 | 15 → 9 |

## Recheck an installed release

From the repository root, use PowerShell and run the following checks. Specify the main Cloudy process with -RootId when more than one installation is running.

```powershell
./scripts/perf-samples.test.ps1
./scripts/perf-check.ps1 -Minutes 10 -IntervalSec 5
./scripts/perf-check.ps1 -Minutes 10 -IntervalSec 5 -Soak
```

Repeat the budget check with Home open and closed. Hold the theme, display count and agent activity constant. The default check fails above 220 MiB private commit or 5% average CPU. Soak evaluates growth only, comparing the second tenth of the run with the last tenth and failing above 10%. An overnight check can use -Minutes 1440. Keep capture, click-through, drag, menu reopening and taskbar recovery in the manual Windows release checklist.

## Stability and release checks

Home rendered on initial open and all ten subsequent open/close cycles. The hidden menu was released. After these cycles a 10-minute run with Auto, the pet and island visible, and the dock set to auto-hide held nine processes for all 117 samples. The final sample was 237.14 MiB resident. Memory growth passed, but average private commit exceeded the 220 MiB budget. Home open and several transitions also exceeded 5% CPU. The short Battery saver phase completed at 1.69% CPU.

This is a local unsigned x64 NSIS build of 0.0.2. Vite still warns about the shared 662 kB chunk. The installer archive passed 7-Zip validation. The packaged executable matches the release binary after the expected three-byte Tauri NSIS marker patch, and both helper executables match their release builds. Neither the installer nor the running production installation was used for the isolated tests. Physical low-end hardware, active agents, real taskbar takeover, visual smoothness, upgrade of a live profile and a 24-hour run remain unverified.

Selected output from the checks follows.

```text
packages/pet-rig typecheck: Done
apps/desktop typecheck: Done
packages/pet-rig test:       Tests  666 passed (666)
Test Files  24 passed (24)
     Tests  147 passed (147)
eslint exit 0
test result: ok. 158 passed; 0 failed; 4 ignored; 0 measured; 0 filtered out; finished in 0.76s
PASS - process tree, memory, CPU, child exit, PID reuse and root restart
Average private commit: 361.5 MiB (budget 220)
Average private working set: 253.2 MiB
Average CPU: 3.22% (budget 5%)
Commit growth after warm-up: 0.4% (limit 10%)
PASS
Finished 1 bundle at:
Cloudy_0.0.2_x64-setup.exe (6.04 MiB)
PASS - packaged binary matches release with NSIS marker, both helpers match, no probe build
```

The four ignored live Rust tests cover devices, lyrics, sensors and weather.

## Installed on the development PC, 2026-12-28

The build was installed over 0.0.2 on a live profile. All 51 stored settings kept their values and the database passed its integrity check. Samples are about 50 seconds each of the real app: dock on auto-hide with Glass, pet and island visible, the PC in normal use.

| Sample | CPU | RAM (MiB) | Commit (MiB) |
|---|---:|---:|---:|
| Before, about 90 minutes after launch | 5.37% | 546.4 | 1273.3 |
| After, 1 minute after launch | 6.40% | 382.1 | 620.2 |
| After, 2 minutes | 3.87% | 355.7 | 537.5 |
| After, 4 minutes | 7.65% | 360.6 | 545.3 |
| After, 6 minutes | 3.86% | 360.4 | 590.6 |

Memory use is clearly lower, although uptime differs between the two builds. CPU is not reliably lower. A per-process trace showed 3-5% with the mouse still and 7-10% while it moved, spread over every Cloudy renderer and the GPU process. The isolated benchmark had no real mouse movement, so it missed this.

The first explanation, pointer updates, turned out to be a small part. See the next section.

## Constant CPU cost found and fixed, 2026-12-28

Hiding one window's content at a time in the running app showed that the resting island caused about half of Cloudy's CPU. Its breathing green ring, or its four moving bars while an agent works, ran as endless CSS animations. Those redraw at the screen's refresh rate, 166 Hz on this PC.

| Live test, 6 s each, two rounds | CPU | Graphics process |
|---|---:|---:|
| Nothing moving | 2.00%, 3.18% | 0.46%, 0.79% |
| Bars as before | 3.50%, 3.26% | 1.74%, 1.41% |
| Ring as before | 3.85%, 4.05% | 2.11%, 2.26% |
| Moved 4 times a second | 2.06%, 2.47% | 0.76%, 0.85% |

`island/steps.ts` now moves them 4 to 6 times a second. The core also sends pointer updates at full speed only beside a window's visible parts.

Installed build before and after, `scripts/perf-mouse.ps1`, average of two runs with an agent working:

| Pointer | Before | After |
|---|---:|---:|
| Still | 3.3% | 2.3% |
| Far from everything | 3.9% | 3.0% |
| Empty part of the island window | 4.6% | 3.5% |
| Empty part of the pet window | 4.1% | 2.6% |
| Above the dock | 4.9% | 4.7% |

Single runs vary by a point or more, and the dock row shows no clear gain. The 7-10% seen during real use has not been reproduced by script, so it is not proven fixed. RAM stayed at about 324 MiB; see `PLAN_LIGHT_CLOUDY.md`.

Checks: 149 desktop tests, 161 Rust tests (4 ignored), TypeScript and lint pass. Dock reveal and hide, and island open and close, were checked in the installed app. All 52 settings kept their values.
