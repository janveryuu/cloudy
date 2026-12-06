# Cloudy Farm redesign prompt for Claude Code

Turn the Farm pane in Cloudy Home into a small cloud-fed garden where my pets plant, water, harvest, and carry produce to market. I should understand what each plot needs at a glance, even when every bed is empty.

Before editing app code, offer minimal, balanced, and hardened with scope and time estimates and wait for my choice. Recommend balanced. Minimal covers the new scene and action labels with basic pet reactions. Balanced delivers the design and chore sequences below. Hardened adds deeper interaction and performance regression coverage across WebView, resize, and power modes.

## Use these references

- `assets/farm/cloud-garden-mockup.png` shows the target composition and two pets working. Its labels and values illustrate one possible farm state.
- `assets/farm/cloud-garden-backdrop.png` is the clean production art. Encode it to WebP under `apps/desktop/public/farm/` and use it behind live controls. Keep the stage readable if the image fails.
- Use MindMarket's light floating controls and spare hierarchy as a reference. Use Cloudy's existing Nunito and theme tokens, with cream controls, warm dark ink, sage accents, and a clear focus ring. [MindMarket reference](https://styles.refero.design/style/9130ad37-bf80-458f-b808-ac0ef6a8d1e9)

Read `PRODUCT.md` and the current diff first. Work through `apps/desktop/src/windows/FarmWindow.tsx`, mounted by `apps/desktop/src/home/HomeWindow.tsx`. Respect the in-progress Home changes. Reuse `apps/desktop/src/farm/CropSprite.tsx`, the existing farm commands in `apps/desktop/src-tauri/src/farm.rs`, and `@cloudy/pet-rig`.

## Make the garden playable

- Anchor nine live plots to the clearing. Use warm timber and dark soil for unlocked beds and low clover with a lock stake for locked plots. The backend supplies availability and crop data. Make Plant, Water, Harvest, time remaining, and the unlock requirement legible without hover or color alone. Give ready crops the clearest action.
- Put compact level, XP, next seed, and coin status above the scene. Align well capacity and recharge information with the well and the market button and daily limit with the stall. At narrow widths, move these controls into a compact row. Use a shared stage coordinate system so props, plots, and pet waypoints track the image through resize and cropping.
- Show seed cost, grow time, sell value, and the reason a seed is unavailable. Show stock and remaining capacity in the market. Use keyboard-operable buttons, visible focus, modal focus containment, Escape to dismiss, focus return, and concise status announcements. Give loading, unavailable data, empty barn, depleted well, and capped market clear states.

## Choreograph the pets

Use the selected pet and its equipped look as the lead. Use the existing vanilla Mochi as a small market helper if space allows. The lead handles all chores in the single-pet layout. Route around beds via the stone path and aisles, face the destination, and ground each sprite with a small shadow.

| Action | What the player sees |
| --- | --- |
| Plant | The pet trots to the selected bed, tips a seed pouch, and pats the soil with a quick dust puff. |
| Water | The pet moves to the bed and tips its copper can. A little cloud puff and a short arc of blue drops land on the soil, which darkens as the watered marker appears. |
| Harvest | A crop pops into a basket and the pet cheers. The bed clears and farm XP updates immediately. |
| Sell | A pet carries the basket to the stall. The coin count and market usage update with a short confirmation. |
| Unlock | The lock stake drops away as the clover patch becomes a raised bed. |
| Idle | The pet occasionally checks a bed or rests at the well. Use a slow ripple and an occasional drifting leaf for quiet ambient motion. |

Use Motion and CSS transforms and opacity. Prefer `usePetController` with `LivePet` to keep rig redraws local. Use brief action cues, a bounded chore queue, and cancellable animations. Pause ambient loops when hidden, reduce them in saver mode, and use static poses and brief fades with reduced motion. Keep decorative layers clear of hit targets.

## Keep state correct and verify

Only explicit player actions invoke farm mutations. Render the authoritative state from `farm://state` and the existing queries. Fire a short confirmation as soon as the command succeeds and let the pet follow through visually. Block duplicate requests while the control is pending and allow retry on failure. Plant and water return Rust `Result<(), String>`. Use promise fulfillment as success so the acknowledgement works with a unit payload. Keep existing saves, timers, unlocks, water consumption, and reward rules compatible.

Exercise Home → Farm at 1240×800 and at the 960×640 minimum window size. Verify a fresh level-one farm, plant → water → harvest → sell, a locked plot, unavailable water, and a full market. Check keyboard, resize during a chore, reduced motion, and visibility pause. Run and report the actual outputs of `pnpm --filter @cloudy/desktop typecheck`, `lint`, `test`, and `build`. Record the start-to-finish checks you completed in the real Tauri window and flag any you couldn't exercise.

<details>
<summary>Source prompts from the built-in ImageGen tool</summary>

The supplied PNGs are the art references for this design handoff.

### Backdrop

Use case: stylized-concept. Create ONE new full-bleed landscape environment painting for the Cloudy desktop pet farm, the actual clean background layer behind live React gameplay. Reference image 1 is the current Cloudy Farm screenshot and establishes the roughly 3:2 desktop framing, top HUD clearance, and central plot location. Reimagine that same farm as a small cloud-fed pocket garden with a distinct personality, original art. Deliver only the new environment artwork with zero interface or window chrome.

Compose for an approximately 960-by-640 desktop content area with an elevated three-quarter view down into a tabletop-like garden clearing. The near ground must feel like a physical place that little squat pet mascots can walk around. In the top third, a low curved split-rail fence frames distant sleepy layers of sage hills and blue-grey cloud banks lit by a soft early-morning apricot glow. Behind the left edge of the garden put a distinctive low round stone well in robin-egg blue, with a cloud-shaped copper cap and a cool pool tucked under a bent copper pipe. To the right put a tiny timber produce kiosk with a soft berry-red and cream scalloped awning and a couple of empty wood crates. Keep both buildings within the horizontal 10–90% safe area and separated by the open playfield. A mellow honey-stone path rises from bottom center and forks around the left and right edges of the playfield, connecting the well and stall. Sparse daisies and clover rim the path, with richly painted grasses and layered orchard foliage in the near corners. A couple of pale blue watering tiles and tiny practical garden details add a sense of daily care. Background visual story is a miniature garden built to catch and use the morning clouds.

Critical production layout: give the middle x=27–73%, y=34–80% one uninterrupted broad even plane of gently textured low sage-green turf, sufficient for all nine live garden beds and their small aisles. The backdrop must support dark soil and colorful crops as the future focal point. Do not mark bed sites or add any silhouette, stripes, walkways, deep shadow, rocks, flowers or fixtures inside that central rectangle. Keep the top 10% and bottom corner areas visually quiet for real interface controls. The flanking well and awning should read as in-world landmarks at small window sizes, with their bases around y=62%; keep their space free of surrounding clutter. Childlike warmth with sophisticated art direction: hand-painted 2D storybook game art, gouache texture visible in midtones, crisp hand-shaped silhouettes, dimensional stone and painted weathered wood, cooler lush sage and moss, oat limestone, copper and muted coral accents, soft ambient shadows, warm sidelight. Keep the scene welcoming, uncluttered and clear with readable silhouettes, zero artificial bloom, no strong lens perspective, no excessive detail across the central lawn.

STRICT: no playable beds, crops in the center, pets, people, animals, active water drops, VFX, text, numbers, letters, icons, sign lettering, typography, overlays, HUD, mockup frame, logos or watermark. Create one cohesive image, no collage or reference screenshot elements. Approximately 3:2 landscape, high resolution.

### Mockup

Use case: ui-mockup. Make ONE polished in-app screenshot concept for Cloudy Farm by editing reference image 1, the clean painted environment. Preserve the composition, camera, and the specific copper cloud well at upper left, berry-and-cream market awning at upper right, distant sunrise, and stone loop path exactly as the stage. Add the active game and subtle HUD in front of it. Reference images 2 and 3 are only for mascot identity: actual orange whipped-cream-tuft pixel pet and actual vanilla pixel pet. Keep their same squat low silhouettes, simple stubby feet and hands, blush, brown pixel outline and iconic faces. Treat the mixed pixel-character / hand-painted-background pairing as Cloudy's identity. This is a 3:2 landscape view of the playable farm, edge to edge, without desktop title bar.

Show EXACTLY NINE garden positions arranged as a visually tidy, centered three-by-three (three columns, three rows), with small grass aisles and visible grounded shadows. Center the layout around x=50%, y=56%, occupying x=28–72% and y=29–79%. Perspective mildly foreshortened. The nine positions are visually distinct, with exactly FOUR active dark raised beds and FIVE soft locked patches. Row 1 from left to right: a mature sunny sunflower bed with a tiny cream “Harvest” action tag, a small growing carrot bed with a legible “16m” tag, a dark empty bed with a small always-visible “Plant” tag. Row 2 from left to right: one bed of planted carrot seedlings being watered and two sealed clover lawn patches outlined by short wooden peg corners with tiny wooden lock symbols. Row 3: three matching sealed clover patches with tiny wooden lock symbols. Soil beds are resting on the grass, each using slim weathered honey-wood timber frames, rounded natural-looking corners and rich crumbly dark dirt. Keep their size readable around 115 by 80 at the implied 960px viewport. Locked spaces are quieter and more organic than active beds, same footprint and row alignment, with reason suggested by their little lock stakes. Each tile is separate, no joined platforms, no extra plots. Gaps and labels stay unobstructed.

Give the composition its personality through exactly TWO small Cloudy pets at work, visible at actual app scale, each around 8% of the image width and about the height of one plot, as separate pixel sprites with small grounding shadows. Left of the second row, the orange mascot in reference image 2 crouches with a tiny copper watering can, sending a short gentle aqua droplet arc into the second-row left seedlings. A tiny bright cloud-shaped puff hovers above the watered soil as a fleeting effect, not as a third character. To the right of the plots at the edge of the market path, the vanilla mascot from reference image 3 holds a woven basket with two carrots and takes a step toward the stall, with a couple of soft leaf flecks. Both pets should face their real chore, with recognizable faces and short limbs. They never cover actionable labels or another bed.

UI art direction: minimal compact cream-paper status surfaces with dark plum or moss rounded-sans text, small olive accents, fine soft gold outlines, no neon or glassmorphism. Float one short parchment strip at top left with a thin moss XP bar and exact text “Farm level 1” and “14 / 60 XP”. One narrow top-right pill reads “Strawberry · Lv. 2” and one button-sized coin counter next to it reads “77” with a small golden coin pictogram. One small cream chip next to the well reads “Well” and “5 / 6”, with an outlined water drop. One chip next to the stall reads “Market” and “0 / 40 today”. Use no other text or labels apart from the three small plot tags already listed above. Keep a quiet top margin and no oversized title. Main focus is the pair of actual pets tending nine readable garden positions. Original warm storybook gouache, restrained contrast in the environment, crisp state indicators and UI text. No badges, external logos, watermark, people, tutorial layer, shop panels, border or fake device frame. One complete art-directed credible game screen.

</details>

