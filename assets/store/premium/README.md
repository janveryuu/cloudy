# Cloudy premium store artwork

This pack gives every current store item new pixel artwork and adds ten items per section. Existing items retain their catalog IDs, display names, slots, prices, level gates, and set links.

| Section | Replacements | Additions | Total |
| --- | ---: | ---: | ---: |
| Wear | 21 | 10 | 31 |
| Friends | 6 | 10 | 16 |
| Auras | 4 | 10 | 14 |
| **Total** | **31** | **30** | **61** |

Use `manifest.json` to look up each transparent PNG by catalog ID. `sprites/` contains the individual cutouts and `atlases/` contains the original ImageGen sheets. `image-prompts.json` records the sheet prompts and row-major item order. The jet exhaust in the manifest is an extra sprite for the existing Jetpack.

The [Wizard School try-on](wizard-try-on.png) shows the intended scale and relationship of the hat, glasses, wand, Owl, and Arcane Aura on Tangerine Bun. Use the individual sprites for the live composition.

## Prompt to paste into Claude

> Integrate the artwork in `assets/store/premium` into Cloudy's Store and desktop pet. Read this guide and the manifest first. Use the matching PNG in the card, the Store try-on, and on the live pet, with the placement and motion notes below. Update the shared catalog with the 30 new IDs. Keep the current ownership, equip rules, and four set rewards. Run the fit and behavior checks at the end before calling the work complete.

### Fit the artwork to the existing rig

- `packages/pet-rig/src/Accessories.tsx` supplies both `ItemPreview` and the equipped layers. Use the same image source for both. Fit card images to their box and keep their aspect ratio. Apply the lock treatment and item labels in the card UI.
- Read anchors from `anchorsOf(look)` in `packages/pet-rig/src/sprites/SpritePet.tsx`. The manifest's `placement.width` is the starting width in pet units. Apply `placement.offset` as local x and y offsets to the anchor. Multiply head, face, and back widths and offsets by that anchor's `k`. The width for hand props, friends, and auras is in stage units. The normalized pivot `[u, v]` is the point inside each cropped image to put on that anchor. Set the height from the PNG aspect ratio. Small adjustments per look are expected. Anchor these PNGs in the head and face's local positions directly so the old SVG coordinate offsets apply only to the procedural art.
- Place hats on the scalp and glasses across the two eyes. Place the ninja mask over the mouth and the star freckles on both cheeks. Leave the far eye of the eyepatch, the eyes above the mask, and the expression beneath each open helmet visible. Let the narrow headband and comet clip share the tuft. Let broad caps and hoods hide it where it would intersect.
- Pivot held items around the grip and move that grip with the hand. Rest the prop off to the side of the keyboard during typing. The water-drinking action takes priority over the equipped hand prop. Mount wings, capes, and packs behind the body. Set their width and offsets so the wings and jet nozzles clear the sides of wide pets.
- Use the friend’s `placement.mode` to pick a ground position or hover offset. Keep the route outside the pet's face, held prop, and status indicators. Use the pet's horizontal movement as a target for follow-through. The friend should have a stable rest position when the pet sleeps.
- Center the aura around the pet's body and draw it behind the body and friend. Use `pose.time` for long, gentle loops and follow the pet's bob and hover. Keep the effect inside the transparent window and the existing effort and attention indicators readable. Scale to the space around each look while keeping the aura's aspect ratio.

### Motion direction

Drive idle loops from the existing pet clock. Use the existing actions for one-shots and trigger them once on entry. In the Store, selecting an item plays its reaction once on the try-on pet, including locked items. Rapid selections replace the previous reaction. Return to the idle pose after each reaction. Preview and desktop play the same timing with the active look's anchors.

The PNGs are static source frames. Whole-sprite transforms work for most motions. Use small independently clipped regions for features such as a wing, tassel, or book ribbon where needed. A glint, steam puff, or particle can be drawn in the existing sprite layer vocabulary. Keep particle counts low. Use a still, representative frame for reduced motion and pause decorative idle motion while hidden. Preserve the existing `needs-you`, error, and done state cues.

Use `sprites/` as master cutouts. Derive smaller runtime images during the app's asset build if the full-resolution textures push the Store above its memory budget. Keep filenames keyed by item ID and preserve pixel edges.

#### Wear

| Catalog ID | How Cloudy uses it | Motion prompt |
| --- | --- | --- |
| `party_hat` | Perches a striped cone on the tuft. | Start upright. On cheer, tip 7° toward the raised hand, overshoot 2°, and settle in 420 ms. |
| `beanie` | Pulls the ribbed cuff down against the scalp. | Keep the cuff anchored. On pat, compress the tall knit and pom 5%, then recover softly over 420 ms. |
| `flower_crown` | Wears an arc of blossoms just above the eyes. | On pat, nod the crown 3° and let one outer petal lift 0.6 units before settling in 440 ms. |
| `headphones` | Sets both pads beside the face. | Hold the band to the scalp. On entering typing, nod 2° twice over 540 ms. During typing, keep the inner face opening steady. |
| `crown` | Balances a gold crown on the head. | On cheer, lift 0.6 units, catch a brief highlight in the raspberry gem, and settle in 530 ms. |
| `wizard_hat` | Wears the wide star-stitched brim above the eyes. | Sway the hat ±2° over 3.4 s. On cheer, tip the brim 5° and let the point follow a beat later. |
| `pilot_helmet` | Rests the raised visor just above the eyes. | Keep the helmet attached and sweep a small cyan highlight along the fixed raised visor on entry to agent work over 450 ms. |
| `pirate_hat` | Tips the brass-edged tricorne with a nod. | On pat, lean the brim 5° and ease back over 420 ms. A short drag can shift it by 3°. |
| `ninja_band` | Wraps the crescent plate across the forehead. | Keep the plate steady. On drag, trail the two right-hand ties up to 6°, then settle in 380 ms. |
| `rainbell_hood` | Wears the padded hood around the face with the bell above the brow. | On pat, swing the bell toggle ±6° twice with damping over 550 ms. Keep the face opening fixed. |
| `comet_clip` | Pins the star to one side of the tuft. | Give the stationary star one subtle mint glint on cheer over 420 ms. |
| `tea_garden_bonnet` | Frames the cheeks with a quilted leaf bonnet. | On pat, nod the flower side 3° and ease it back over 430 ms. |
| `round_glasses` | Peers through clear brass rims. | On stretch, slip the rims down 0.6 units and nudge them back to the eye line in 580 ms. |
| `sunglasses` | Tilts the smoke lenses forward in a cool nod. | On cheer, drop the frames 0.5 units for one beat and return in 450 ms. Keep the smile visible. |
| `eyepatch` | Places the teal leather patch over the eye on the viewer's left. | Hold the patch to that eye. On pat, give the brass stitching a brief highlight over 280 ms. |
| `ninja_mask` | Tucks the silk over the lower face. | Breathe the lower fabric edge gently by 2% over 3.6 s. Release to a still shape during sleep. |
| `aurora_visor` | Looks through the open mint-and-lilac frame. | On entry to agent work, cross the top rim with one mint-to-lilac glint over 480 ms. |
| `constellation_freckles` | Wears two copper star clusters below the eyes. | On pat, brighten the outer stars one after the other over 440 ms. The centers stay pinned to the cheeks. |
| `coffee` | Raises the paper cup for a short imaginary sip. | In try-on or on cheer, lift it 1.3 units toward the mouth, tip 10°, hold 140 ms, and return by 700 ms. |
| `wand` | Draws a little arc with the lilac star tip. | On cheer, sweep the wrist 15° over 600 ms. A tiny star at the tip fades at the end of the arc. |
| `lightsword` | Raises its cyan costume prop in a brief salute. | On cheer, rotate 12° from the grip and settle in 520 ms with one modest light pulse. |
| `cutlass` | Holds the carved wooden toy out to the side. | On cheer, tip its rounded blade up 10° in a small salute and reset over 520 ms. |
| `shuriken` | Spins a folded paper pinwheel in its hand. | On cheer, make one slow 90° rotation at the grip over 600 ms. The paper stays in the hand. |
| `pocket_lantern` | Carries the copper lantern by the loop. | On entering sleep, lower the hand by 0.8 units and fade the glass highlight to a warm low glow over 750 ms. |
| `cloud_tea` | Cradles the foam-topped cup by its handle. | On pat, lift it 0.8 units and emit one short steam curl above the foam. Lower it gently by 650 ms. |
| `field_notebook` | Holds the book beside the keyboard. | On entry to agent work, tilt the cover 8° and let the bookmark lag behind. Rest the book against its side after 500 ms. |
| `cape` | Wears the red cape from the shoulders. | Keep the upper clasp fixed. On drag, trail the lower fabric up to 1.2 units and let the hem settle in 500 ms. |
| `wings` | Opens both feather wings during a hop or cheer. | Lead from the roots. Flap both sides out and back once over 600 ms. Rest with both tips visible. |
| `jetpack` | Keeps the two exhaust nozzles just outside the body. | On cheer, grow one small cyan plume per nozzle, hold briefly, then taper both to zero within 520 ms. |
| `moth_wings` | Holds the soft celadon wings like a mantle. | On pat, fan the halves outward by 6° from their roots and relax over 720 ms. |
| `weather_satchel` | Slings the bag across the back with the charm peeking out. | On drag, let the bag lag 0.8 units. Let the sun charm swing once before resting over 450 ms. |

#### Friends

| Catalog ID | What the friend does with Cloudy | Motion prompt |
| --- | --- | --- |
| `kitten` | Sits at Cloudy's side with its tail tucked in. | Breathe slowly. When Cloudy gets a pat, lift the near paw 0.6 units and ease back over 550 ms. |
| `duckling` | Waddles up to the pet and pauses. | On drag release, take two tiny alternating step bobs, then settle at the side over 620 ms. |
| `owl` | Turns toward the pet when work begins. | Blink once, tilt 5° toward the pet, and settle over 600 ms. Use a sleepy still pose during sleep. |
| `robot` | Mirrors a successful agent run with a pleased screen. | On done, brighten the eye pixels in a moving sweep and make a 0.5-unit bounce over 490 ms. |
| `parrot` | Gives Cloudy a curious head tilt. | On pat, nod toward Cloudy twice, with a 4° maximum over 620 ms. |
| `frog` | Matches Cloudy's cheer from the floor. | Crouch 8%, hop 1.4 units, and squash lightly on landing. Finish in 600 ms. |
| `friend_moth` | Hovers near the pet's shoulder. | Drift ±0.7 units over 3.8 s. Open and close the visible wing once on pat over 580 ms. |
| `friend_snail` | Slowly catches up with its teapot shell. | After drag release, slide 2 units toward its normal resting point. Tilt the shell 3° and settle over 850 ms. |
| `friend_fox` | Curls close beside the pet with a candle on its head. | On sleep entry, crouch 5% and ease the candle's highlight down over 800 ms. Hold a warm steady flame. |
| `friend_otter` | Shows Cloudy its little shell. | On pat, tuck down slightly, then lift the shell 0.6 units and return in 630 ms. |
| `friend_axolotl` | Paddles alongside Cloudy at a low hover. | Tide the tail and outer gills by a few degrees over 3.8 s. Rise 0.7 units on cheer. |
| `friend_puffin` | Salutes with its near flipper. | Pan its gaze toward the pet, tip 5°, and give one wing flick on done over 550 ms. |
| `friend_jelly` | Floats beside Cloudy like a little lantern. | Ease up 0.9 units over 4.2 s and stretch the ribbons 5% on the descent. |
| `friend_turtle` | Plods next to the pet with a tiny lit lighthouse. | Follow with two slow body rocks after drag release. On done, brighten the lantern windows once over 620 ms. |
| `friend_manta` | Glides near the pet with spread paper wings. | Use an asymmetric glide of ±1.1 units with ±4° of bank over 4 s. |
| `friend_firefly` | Floats just to the side of Cloudy's head. | Trace a tight 4.6 s figure eight and softly pulse the abdomen once near the pet. |

#### Auras

| Catalog ID | Effect around Cloudy | Motion prompt |
| --- | --- | --- |
| `aura_arcane` | Violet spell arcs open around the Wizard School look. | Breathe the arcs from 98% to 102% over 5.4 s. On cheer, lift two lilac charms 1.1 units before they fade. |
| `aura_stars` | A tilted orbit and comet frame the Star Pilot look. | Send one glint along the outer elliptical orbit every 5.8 s. On done, add a short comet trace in the upper outside corner. |
| `aura_waves` | Twin turquoise crests frame the Pirate Tide look. | Alternate a 0.6-unit left and right crest lift over 4.8 s. On cheer, lift two small bubbles outside the body. |
| `aura_moon` | Moonlit cloud drifts flank the Moon Ninja look. | Float the moon and clouds slowly by 0.7 units over 6.4 s. On entering sleep, ease them down to a stable low glow. |
| `aura_aurora` | Mint and lilac ribbons fold over the pet. | Sway the crown arc 1 unit over 6 s with a softer trailing motion on the lower glints. |
| `aura_ember` | Copper embers rise along both outer edges. | Raise two small embers 1.4 units and fade them on staggered 3 s cycles. |
| `aura_dew` | Teardrops and leaves frame the body. | Let one dew bead fall 1.2 units and dissolve beside a leaf every 4.6 s. |
| `aura_bloom` | Pink petals drift in an open diagonal. | Move three petals past the pet's outer edges on staggered 5.2 s loops with a small turn. |
| `aura_frost` | Fine ice threads hold the wreath around the pet. | Move one soft shimmer along the large crystal every 6 s. Hold the underlying crystal art still. |
| `aura_honey` | Broken honeycomb fragments outline the pet. | Rock opposite amber fragments by 3° over 5.2 s. Let one droplet ease down and fade. |
| `aura_dusk` | Plum clouds pull toward an open twilight center. | Drift the two cloud bands apart by 1 unit and back over 6.8 s. Fade the gold star gently once per loop. |
| `aura_firefly` | Gold-green lights gather around the pet. | Stagger opacity on three peripheral lights over 5.2 s. Give each light a separate low-amplitude path. |
| `aura_prism` | Color facets open around the sides of the pet. | Rotate two edge facets ±3° over 5.4 s. On cheer, move one colored glint along the outside. |
| `aura_thunder` | Soft slate clouds and a tiny lightning mark crown the pet. | Let three short cyan rain ticks drift down and fade every 5.8 s. On done, brighten only the small bolt for one slow pulse. |

### Catalog and fit checks

- The manifest includes suggested coin tiers and level gates for the additions. They follow the current in-game price ladder. The ten new Auras are proposed coin purchases. The four current Mythic Auras retain their set-completion rewards.
- Check all eight pet looks in the Store and the live window. Try the widest headwear with glasses, a hand prop, wings, a Friend, and an Aura equipped together. Check the live viewport at default scale and at the smallest supported setting.
- Check all four existing sets, old inventory restoration, one item per slot, a newly purchased item appearing on the live pet, and locked try-on. Confirm the reward auras unlock on completion of their original sets.
- Verify idle, typing, sleep, drag, drink, pat, cheer, and agent status transitions. Check reduced motion, active state readability, and visual clipping near the taskbar window edges. Compare idle CPU and memory against Cloudy's current release budget.
