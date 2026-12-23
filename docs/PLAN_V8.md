# Cloudy v8: splash, menu, closet, farm, pets, dock, island

Status: **approved 2026-12-24: Hardened scope, farm option A, item art reworked in-house, dock and island as listed. Memory goal 50 to 100 MB, reported with real numbers.**
Written 2026-12-24 against `origin/main` (bbf26ad). The open checkout (`feat/pets-v2`) is 35 commits behind that and has nothing of its own, so all work starts from `origin/main` in a new worktree, `../CLOUDY-v8`.

Contents: [Findings](#1-findings) · [Foundation](#2-foundation-one-pixel-stage) · [1 Splash](#3-splash-item-1) · [2 Menu](#4-right-click-menu-item-2) · [3 Fit](#5-item-fit-item-3) · [4 Items, friends, auras](#6-items-friends-auras-item-4) · [5 Farm](#7-farm-item-5) · [6 Lifting](#8-lifting-the-pet-item-6) · [7 Pet actions](#9-pet-actions-item-7) · [8 Dock](#10-dock-item-8) · [9 Island](#11-island-item-9) · [Scope](#12-scope-tiers) · [Phases](#13-phases) · [Proof](#14-proof) · [Risks](#15-risks) · [Decisions](#16-decisions)

---

## 1. Findings

Read from the code, plus a render of every wearable item on all 8 pets.

| # | You reported | Cause |
| --- | --- | --- |
| 1 | Splash shows the chosen pet | `SplashWindow.tsx` reads `pet.main`. The progress bar is also fake: a fixed 1.4 s, and `lib.rs` always waits 1.6 s whether or not the app is ready. |
| 3 | Headphones and bonnet don't fit | Each item has one size and one position for all 8 pets, and is one flat image drawn in front of the face. Headphones cover the eyes, fully or partly, on all 8 pets. |
| 4 | Items look like stickers | Each item is one still image. Most move only on a trigger, for under a second. |
| 6 | Pet can't be lifted in the lab | `PetStage.tsx` stops the pet's invisible 389 px box at the ceiling, not the pet. The empty space above its head hits the top first. |
| 8 | Two dock buttons do the same thing | Both call `openMenu("tray")` in `DockWindow.tsx`. |

Problems you did not list, found on the way:

- **Cloudy has a hole in its head.** Any hat that hides the curl leaves a gap you can see through. This is a large part of why the headphones and bonnet look wrong on Cloudy.
- **Back items vanish on small pets.** The jetpack is almost fully hidden behind Honey Pup and Berry Mouse, and the cape barely shows on them or on Clover Turtle.
- **The desktop pet has a top limit too.** Dropped near the top of the screen, it springs back to about 80 px below the edge. Same kind of mistake as the lab.
- **Drawing the pet is expensive.** Measured on the installed app with an agent working:

| | Now | Target in PRODUCT.md |
| --- | --- | --- |
| Memory (private) | 479 MB | 220 MB |
| CPU, whole machine | 8.9 to 9.7 % | 5 % |
| Pet window alone | about half of one CPU core | |

The 220 MB target was measured on 2026-12-05. These readings are short (10 and 20 s); phase 0 repeats them properly with `scripts/perf-check.ps1`.

## 2. Foundation: one Pixel Stage

The pet window draws without the graphics card, and React rebuilds the pet's SVG on every frame. Particles, moving friends and richer actions on top of that would make it worse. So this comes first.

- New `packages/pet-rig/src/stage/`: one canvas that draws pet, items, friend, props and aura from the same `PetEngine` pose. Parts are turned into bitmaps once, then only moved.
- **One pixel grid.** Pets are chunky pixel art, items are finer pixel art, and props are smooth vectors. Everything snaps to a shared grid (0.25 pet units, about 1 screen pixel on the desktop pet), so it looks like one artist drew it.
- Auras are simulated on that small grid, so strong effects stay cheap without the graphics card.
- `CloudyPet` (SVG) stays for small still portraits. `LivePet` switches to the stage behind the same props, so callers don't change.
- **Gate:** the pet window must use less CPU than today before anything is built on it. If it doesn't, I stop and tell you.

## 3. Splash (item 1)

Always Cloudy, whatever pet is chosen. Text: "Cloudy is waking up".

**Scene, 480 × 320, rounded:**
- Sunset sky: plum at the top, coral, tangerine, peach at the horizon, with a large pale sun half set.
- Three banks of pixel clouds drifting at different speeds, lit orange underneath.
- Cloudy hops from cloud to cloud: crouch, leap, curl trailing behind, squashy landing. The cloud dips and puffs. It loops cleanly, so any loading time works.
- Small birds, warm sparkles, light sweeping across the clouds.
- **Ending:** Cloudy makes one big jump past the sun, the clouds part, and Home or the desktop pet appears.

**Real loading:** the splash closes when settings, dock, island and pet report ready. Minimum 1.2 s so the hop reads, maximum 6 s so it can never hang. The bar shows real steps.

Reduced motion: a still sunset with Cloudy breathing.
Files: `SplashWindow.tsx`, new `splash/SunsetScene.ts`, `lib.rs`, `tauri.conf.json`.

## 4. Right-click menu (item 2)

Today: a header, tasks, 4 tiles, then 9 same-looking rows with thin outline icons. Nothing stands out, and the rows don't show their state.

**New layout, top to bottom:**
1. **Hero:** your live pet, wearing its items, on a cloud. The sky follows the time of day. Name, level ring, coins, streak. Click the pet to pat it.
2. **Quick toggles:** Focus, Do not disturb, Theme, Hide pet. They light up when on.
3. **Four places** as larger tiles with live hints: Farm "2 ready", Store "3 you can afford", Lab, Home.
4. **Today's tasks** as one line with progress. Opens in place. Claim pops coins into the counter.
5. **Settings rows** in two groups, each showing its value: Pet "Cloudy", Agents "2 working", Reminders "On", Dock, Language "English".
6. **Footer:** Settings and Quit, kept quiet.

**Icons:** a custom set of about 24 filled two-tone glyphs on soft coloured rounded tiles, like iOS Settings. One set, also used in Control Center and Home. No outlines.

**Feel:** opens from the pet, rows arrive in a quick stagger, sub-pages slide with a back gesture. Full keyboard support. All café themes and both glass themes keep working.

Files: `MenuWindow.tsx` split into `menu/{Hero,Toggles,Places,Tasks,Rows}.tsx`, new `components/icons/`.

## 5. Item fit (item 3)

- **Fill the hole** in Cloudy's head in the sprite tool.
- **Measure each pet's real head outline** from its pixels, and place items on a wear line: *top* (crown, party hat), *brim* (beanie, wizard, pirate), *wrap* (bonnet, hood, helmet), *over-ear* (headphones), *forehead* (ninja band).
- **Front and back pieces.** Headphone band passes behind ears and tufts, cups sit at the sides of the head. Bonnet, hood and helmet get a back shell and a front rim that frames the face. The cape gets a collar in front.
- **Back items scale to the body**, so wings, cape and jetpack show on small pets.
- Hand items sit in the paw, with the paw drawn over the handle.
- A small override table for odd pairs, for example bonnet on Pebble Seal.

**"Fits" becomes a test.** For all 31 wearables on all 8 pets (248 pairs): eyes are not covered unless the item is eyewear, nothing floats off the head, and back items stay visible.

## 6. Items, friends, auras (item 4)

IDs, prices, levels, sets and everything you own stay the same.

Every item gets three layers: an **idle loop** (always), **follow-through** (reacts when the pet moves), and a **reaction** (typing, done, sleep, pat).

### Wearables

| Item | Idle | When things happen |
| --- | --- | --- |
| Party hat | Tip wobbles, stripes shimmer | Confetti when done |
| Cozy beanie | Pompom sways | Pompom bounces while typing, slips down in sleep |
| Flower crown | Petals breathe | Sheds petals when patted |
| Headphones | Cups pulse softly | Beat bars and notes while music plays |
| Tiny crown | Gem glint travels | Tilts on drag, shines when done |
| Wizard hat | Tip curls, stars twinkle | Sparks while thinking |
| Pilot helmet | Straps swing | Goggles drop down on fast drag |
| Pirate hat | Feather sways | Tips itself on hello |
| Ninja band | Tails flow | Tails whip on drag |
| Rainbell hood | Bell sways, drip falls | Bell rings when you're needed |
| Comet clip | Bigger, with a looping tail | Shoots across the head when done |
| Tea garden bonnet | Flower opens and closes | A butterfly lands while resting |
| Round glasses | Glint slides across | Pushes them up while reading |
| Sunglasses | Slow shine | Drops them on when done |
| Eyepatch | Strap flexes | Flips up when surprised |
| Ninja mask | Breathes with the pet | Puffs when running |
| Aurora visor | Colours scroll | Scan line while searching |
| Constellation freckles | Stars twinkle in turn | Lines join them while thinking |
| Takeaway coffee | Steam | Sips when resting |
| Star wand | Star spins slowly | Casts when done |
| Light blade | Blade hums and glows | Swings while running |
| Wooden cutlass | Gentle sway | Flourish when done |
| Paper shuriken | Slow spin | Spins fast while working |
| Pocket lantern | Flame flickers, light on the ground | Brighter at night |
| Cloud tea | Tiny cloud floats above | Rains into the cup |
| Field notebook | Pages lift | Pencil writes while reading |
| Hero cape | Ripples | Streams behind on drag |
| Angel wings | Slow beat, a feather drops | Flaps when lifted |
| Jetpack | Pilot light | Flames and smoke on lift |
| Moth wings | Dust shimmer | Flutters |
| Weather satchel | A little cloud peeks out | Shows your real weather |

### Friends (16)

Each friend is cut into parts, blinks, and gets its own small brain: it wanders, sits, plays, looks at you and at the pet, watches typing, curls up when the pet sleeps, jumps on done, and chases when you drag.

| Friend | Signature move | Friend | Signature move |
| --- | --- | --- | --- |
| Kitten | Pounces near your cursor | Candle Fox | Flame flickers, brighter at night, play bow |
| Duckling | Waddles, falls over, gets up | Pocket Otter | Rolls over, juggles a pebble |
| Owl | Head turns right round, reads along | Mint Axolotl | Swims loops |
| Robot buddy | Antenna blinks with agent state | Button Puffin | Slides on its belly |
| Parrot | Bobs to music, mimics typing | Jelly Lantern | Pulses and glows |
| Frog | Long hops, catches a fly | Lighthouse Turtle | Its light sweeps round when you're needed |
| Velvet Moth | Circles the nearest light | Paper Manta | Folds, unfolds, glides figure eights |
| Teapot Snail | Puffs steam, whistles when done | Amber Firefly | Blinks patterns |

### Auras (14)

Built as real effects **behind and in front** of the pet. They grow with how hard your agent works and burst when it finishes.

| Aura | Effect |
| --- | --- |
| Dew | Drops bead, slide and splash, with a small rainbow |
| Ember | Rising sparks, heat shimmer, fire ring at high effort |
| Bloom | Vines grow round the pet, flowers open, petals swirl |
| Honey | Honey drips and stretches, bees orbit |
| Firefly | A swarm that forms shapes, such as a heart when done |
| Frost | Ice crystals grow, then shatter into snow |
| Dusk | Sunset ring with drifting clouds and birds |
| Thunder | Storm cloud above, branching lightning, charged ground |
| Aurora | Curtains of light folding across the sky |
| Prism | Orbiting shards that split light into beams |
| Arcane (Wizard set) | Turning rune circles, a portal opens under the pet |
| Stars (Pilot set) | Warp-speed starfield, a planet in orbit |
| Waves (Pirate set) | A curling wave wraps the pet, a fish jumps through |
| Moon (Ninja set) | Moon rises, shadow clones step out and back |

Lightning and bursts stay under 3 flashes a second for safety. Reduced motion gets a calm version.

**Store:** cards play their animation when you point at them, the try-on stage is larger, and each item has a "See it react" button.

## 7. Farm (item 5)

**Yes, it can be 3D.** Cloudy Home already runs on the graphics card.

| Option | Look | Cost |
| --- | --- | --- |
| **A. 3D pixel diorama (recommended)** | A real 3D floating cloud island you can turn and zoom, drawn in chunky pixels, with your pixel pets walking on it and casting shadows | Highest effort. Adds three.js (free, MIT), loaded only when the farm opens |
| B. Layered 2.5D | Today's painting split into moving layers | Medium. Can't turn the view |
| C. Better 2D | Same view, nicer crops and effects | Lowest. Still flat |

Why A in pixels: smooth 3D would clash with pixel pets. Pixel 3D matches them, and it is light to draw because it renders small and scales up. All models are made in code, so the art is original.

**The island**
- Starts small and **grows with farm level**: pond (3), orchard (5), windmill (7), greenhouse (10), a second island with a bridge (15), lighthouse (20).
- Real time of day, and your real weather: rain waters the crops, snow settles.
- Five visible growth stages. Ripe crops bounce and glow.
- Drag across beds to plant, water or harvest several at once. Harvest arcs into the basket.
- Your pets live here: they water, carry, nap under the tree, and chase butterflies.

**What makes it worth coming back to**
- **Sunshine from real work.** Finishing a focus session or an agent task gives your crops a burst of sun. Daily limit. Only Cloudy can do this.
- **Golden crops.** A small chance, worth more.
- **Order board.** Three requests a day from the pets, for coins and decorations. Gives the barn a purpose.
- Later (Hardened): animals, placeable decorations, seasons, cooking treats your pet eats.

**Safety:** existing crops, coins and levels carry over. The rules stay in Rust so they can't be cheated from the page. If 3D isn't available, today's farm still opens. It pauses when hidden and frees its memory when closed.

**Gate:** I build one bed, one pet and the sky first and show you. The rest starts only if you like the look.

## 8. Lifting the pet (item 6)

- **Lab:** limit by the pet's visible body, so it reaches all four edges. Works at every size and for every pet.
- **Desktop:** the same fix, so the pet can sit against the top of the screen. Also used when its saved spot is restored.
- While held: the pet dangles and swings from where you grabbed it, stretches on a fast pull, and lands with a squash that depends on the drop.

Files: `PetStage.tsx`, `PetWindow.tsx`, `pet_window.rs`. Tests for all 8 pets at every edge.

## 9. Pet actions (item 7)

**Rules for all of them:** a small wind-up before big moves, ears, tails and curls that lag behind, a proper settle at the end, props that are pulled out and put away instead of popping in, and pixel-art props that match the pet. Changes can be interrupted at any moment. Keys still react in the same frame.

| Action | New performance |
| --- | --- |
| Drag | Scruffed and dangling, paws paddle, dizzy stars after fast shaking |
| Typing | Each paw hits its own key, leans in with speed, keyboard warms up on a streak, shakes its paws out after |
| Play | Leans into your hand, purrs, rolls over, hearts only when it's earned |
| Bored | Sighs, draws in the dust, balances something on its nose, watches your cursor |
| Sleep | Yawns, circles, curls up, breathes, dreams about its last job, stretches awake |

| Agent state | New performance |
| --- | --- |
| Idle | 12 or more small moments per pet, never two the same in a row |
| Thinking | Paces, taps its chin, the thought cloud fills in, a bulb when it moves on |
| Reading files | Opens a book, eyes follow lines, licks a paw to turn pages |
| Searching | Magnifier with a truly enlarged view, follows footprints, peeks under things |
| Running a command | Small terminal, presses Enter with ceremony, watches the output, crosses its paws |
| Writing code | Two screens of moving code, fast bursts, pauses to re-read |
| Working with a helper | A mini pet runs in, they pass a paper plane, high five |
| Tidying its memory | Sorts papers, stuffs a drawer shut, sits on it |
| Needs you | Rings a bell, waves, then taps the glass, building slowly and never frantic |
| Done | Three different wins, bigger for longer jobs |
| Error | Trips, scratches its head, dusts off. Sympathetic, not sad |

**Effort** changes the body as well as the speed: Low lounges, Medium is steady, High leans in, Extra high has sleeves up and sweat, Max glows with papers flying.

**Each pet acts in character:** Cloudy's curl, Nova's gills and floating, Puff's ears, the Pup's tail, the Turtle's neck, the Mouse's nibbling, the Seal's belly flops, the Vanilla Bun's squish.

**Pet lab** gets buttons for every agent state and effort level, so you can check each one yourself.

## 10. Dock (item 8)

**Fix:** the left button becomes **Control Center**. "^" shows only hidden tray icons, and hides itself when there are none.

**Control Center:** Wi-Fi, Bluetooth, airplane, Focus, Do not disturb, dark mode, keep awake, screenshot, tall brightness and volume sliders, sound output, now playing, battery. Press and hold a tile to open its details in place. Most of these controls already exist in the island and get reused.

| | Suggestion | What it does | Tier |
| --- | --- | --- | --- |
| a | **Matching icons** | Every app icon on the same smooth rounded tile, coloured from the icon. The biggest iOS effect. On/off switch | Balanced |
| b | **Smart Stack** | CPU, memory, weather and volume pills become one widget you scroll through. Clears the crowded right side | Balanced |
| c | **iOS motion** | Icons dim and shrink on press, windows open from their icon, everything can be interrupted | Balanced |
| d | **Jiggle mode** | Hold an icon to rearrange or remove apps | Balanced |
| e | **Window previews** | Hover an app to see its live windows | Hardened |
| f | **Folders** | Drop one app on another | Hardened |
| g | **Badges** | Unread counts, from the notification access the island already offers | Hardened |

## 11. Island (item 9)

What holds it back now: 13 tiny icons to choose from, only one thing shown at a time, and an agent page that is mostly a list.

| | Suggestion | What it does | Tier |
| --- | --- | --- | --- |
| a | **Two things at once** | Music on the left, your agent in a small bubble beside it, like iPhone. Swipe to swap | Balanced |
| b | **Four places, not 13** | Now, Agents, Tools, Controls. Opens on what matters at that moment | Balanced |
| c | **Agent cockpit** | A mini pet per agent acting out its state, time running, last steps, limits as rings | Balanced |
| d | **Answer from the pill** | Allow or deny without opening the island | Balanced |
| e | **Shared motion** | Album art, rings and pets glide from pill to page instead of fading | Balanced |
| f | **More live activities** | Timer and stopwatch, next event countdown, crops ready, agent limit reset | Balanced |
| g | **Jump to the agent** | Click a session to bring its window forward. Needs a test first: matching a session to a window may not work for every terminal | Hardened |
| h | **Now page you arrange** | Choose and size your own widgets | Hardened |

Kept as you decided: the calm resting pill, notch shoulders, up/down movement only, and all skins.

## 12. Scope tiers

| | Includes | My working time |
| --- | --- | --- |
| Minimal | Splash, menu, item fit, lifting, dock button split with Control Center. Items, pets, island and the 2D farm get light polish only | about 1 hour |
| **Balanced (recommended)** | All 9 items: Pixel Stage, 31 wearables, 16 friends and 14 auras animated, every pet action, 3D farm with sunshine, golden crops and orders, dock a to d, island a to f | about 3 hours |
| Hardened | Balanced plus farm animals, decorations, seasons and cooking, dock e to g, island g and h, 24-hour soak test, full review in all 14 languages | about 5 hours, plus the soak |

Times are rough. They cover my writing, builds and checks, not your reviews.

I recommend Balanced first. The Hardened extras are easier to choose once you have used the new farm, dock and island.

## 13. Phases

One pull request each, shown to you before the next starts.

| Phase | Work | Items |
| --- | --- | --- |
| 0 | Worktree, performance baseline, quick fixes: lifting, hole in Cloudy's head, dock buttons separated | 6, 3, 8 |
| 1 | Pixel Stage, with its CPU gate | 7, 4 |
| 2 | Splash and menu, new icon set | 1, 2 |
| 3 | Fit system, 31 wearables | 3, 4 |
| 4 | Friends, auras, store | 4 |
| 5 | Pet actions, props, lab controls | 7 |
| 6 | Dock and Control Center | 8 |
| 7 | Island | 9 |
| 8 | Farm: look test, your OK, then the full build | 5 |
| 9 | Whole-app check: performance, languages, reduced motion, release build | all |

## 14. Proof

For every phase I paste real output from: typecheck, lint, unit tests, `cargo test`, `cargo clippy`, release build. Plus:

- **Fit:** 248-pair test and a picture of every pair.
- **Motion:** recordings of every action and state, not only screenshots.
- **Lifting:** edge tests for all 8 pets.
- **Farm:** Rust tests for each new rule, and an upgrade test from today's database.
- **Performance:** `perf-check.ps1` before and after each phase. No phase may leave resting CPU or memory higher than the phase 0 baseline. The 3D farm may use more only while open.
- **Access:** contrast, keyboard, reduced motion, right-to-left.
- Testing runs in a side-by-side build with its own identity, so your installed Cloudy and its data are not touched.

## 15. Risks

| Risk | Answer |
| --- | --- |
| New renderer changes how pets look | Compare old and new images for all 8 pets before switching |
| Item art can't be split cleanly | Redraw that item on the pixel grid. If it still looks weak, I give you an image prompt |
| 3D farm doesn't feel right | Look test and your OK first. Today's farm stays as the fallback |
| Memory grows | Farm loads on demand and frees on close. Per-phase check |
| Dock and island are already dense | New things replace old ones. The right side of the dock and the island's page list both get shorter |
| Other sessions share the CLOUDY folder | Own worktree. No stash, reset or branch switching |

Not changing: free with no payments, no vendor logos on pets, pet and theme names, saved settings.

## 16. Decisions

1. **Scope:** Minimal, **Balanced**, or Hardened?
2. **Farm:** **A 3D pixel diorama**, B layered 2.5D, or C better 2D?
3. **Item art:** **I rework the current art** onto the pet's pixel grid, or you generate new sheets from my prompts? New sheets could look richer, but depend on your time and need a new fit pass.
4. **Dock:** anything to drop or add from a to g? *Matching icons* changes how your real app icons look.
5. **Island:** anything to drop or add from a to h?
6. **Performance target:** 220 MB is no longer realistic with the dock and island running. I propose "never above today's level", then lower where possible. OK?
7. **Your message ended at "11." with nothing after it.** Was there more?
