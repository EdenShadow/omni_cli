---
name: office-character-studio
description: Create or edit expressive original characters for an Omni AI project. Use for distinct body proportions, outfits, accessories, local changes to an existing design, idle habits, emotional work, celebrations, playful sitting, dance and a nine-state animated web character.
---

# Project character studio

Deliver a runnable character package and a web preview. Establish personality through proportion, expression and movement timing in the actual map.

## Choose the workflow

- For `CUSTOM ACTION`, `kind:action` or `output/action.json`, read [independent actions](references/custom-actions.md). Add one explicitly playable action to the current master with the requested 1–3 random variants. Keep it out of work, idle and celebration pools. The host manages menus, cloud saves, selection and sync. Fireballs, flames and magic circles can extend beyond the character box. Keep the body size and use actionBounds for a complete preview.
- A request for a new character starts a new design. For an outfit, skirt, bow, hat, facial detail or other local change, use [editing and outfits](references/editing-characters.md) on the existing master. Retain identity, action pools and web integration.
- Treat adding, adjusting or removing work emotions as an edit. Follow [emotional work](references/emotional-work.md) and update the face, pose, action pool and buttons together. Locate the specific track/joint for movement fixes. Redesign the silhouette only for a requested full makeover.

## Establish the design

Read the target project's character types, loader, entry points and prior decisions. Preserve existing characters and user edits. Read SCENE_CONTEXT.json when available, otherwise use the project scene to find the palette, furniture, actual display sizes and cast. See [scene fit and cast](references/project-cast.md) when creating or expanding the default cast. Compare characters in the map at real size.

Choose a species or object, personality, job and one identifying feature. Explore three short concepts with distinct silhouettes, then implement the closest fit. Use image tools for exploration when appropriate and turn the design into editable layers. Moving a single static picture does not deliver articulated animation. Before choosing an engine, read [tool selection](references/tool-selection.md). Templates must work independently of other skills.

- The default states are idle, left/right walk, working, tired, done, sitting, pranked and dancing. Omit a standalone turn button. On leaving either walk direction, restore the forward-facing master including scale, facial offsets and far-arm visibility.
- An anthropomorphic object may itself form the head and body. Use custom Bézier contours, unequal masses and modest asymmetry. Do not impose uniform proportions, a fixed shape vocabulary or a 10–15 element ceiling.
- Show limb attachment points and legible expressions. The reference style uses flat colors, dark hand-drawn outlines, small eyes and restrained details. Avoid gradients, glass highlights or soft lighting in that style. Allow boxy, round or slender shapes and respect requested alternatives.
- Use main, secondary and expression accent colors plus light and dark neutrals. Choose props appropriate to the job. Check the silhouette at 64/96/160px on light and dark backgrounds. Reuse the same face, silhouette, palette and accessories across all states. 芽团 demonstrates the package contract. Design a new character's silhouette, face, accessories and signature movement independently.
- Read [body proportions](references/body-proportions.md). Design anatomical proportions, size relative to other members and preview resolution separately. Short, wide, tall, merged head/body and long ears/tails need their own joints, stride, breathing and center of gravity. Different characters can have different viewBoxes and part counts. All states of one character share its master and coordinate system.
- For a group of large, medium and small characters, give each its own silhouette, proportions, tools and signature action. Compare on one floor at one scene scale. For different display sizes of the same character reuse the master. Deliver just one character when requested.
- Default new members to a complete standing silhouette roughly 85–100 world pixels tall in the 124×137 map frame, normally no higher than 105 including hair, ears and hats. For an oversized reference, first scale uniformly by about 12% smaller, then follow [scene sizing](references/body-proportions.md#默认场景体量). Honor explicit large builds. Resize an existing master only when requested. See [art direction](references/art-direction.md) for new or redesigned characters.

## Motion

| State | Visible behavior |
|---|---|
| idle | Base breathing and intermittent blinking plus at least three identity-specific habits drawn from the job, body or accessories. Schedule at random intervals without consecutive repeats. |
| walk-right | Alternate planted feet and opposite arm swings with a slight body rise. The host supplies world movement. |
| walk-left | Required for existing pages. Keep lettering and asymmetric accessories coherent. |
| working | At least five randomized work actions including occupational work, frantic rushing, frustrated rework and dejected persistence. Coordinate pose, face and rhythm, with clear tool contact. Large arm sweeps, leans, weight changes, anticipation and held extremes must read at map size without whole-body jitter. |
| done | Separate state with at least three emphatic celebrations, such as confetti hops, petal sways and a cheering leap. Play full clips and select another without consecutive repeats until explicitly switched. |
| sitting | Separate pool of at least three playful seated habits. Bend legs, hang feet and show hip contact. Retain the character's proportions. |
| dancing | For 跳舞 / Dance see [dance](references/dancing.md). Loop coordinated steps, arm swings and weight changes. The host handles older characters. |
| pranked | For 被整了 / Pranked see [pranked](references/pranked.md). Design a distinct mishap, e.g. sooty tears, a seated cry, petrification or slipping glasses. Trigger independently and clear effects on exit. |
| tired | Half-close eyes, lower head/body, recover slowly. Provide visible movement beyond a floating Z. |

Preserve body width, face shape and accessory proportions while walking. Avoid using horizontal scaleX squash or far-arm transparency to fake a side view. Coordinate gaze and opposing arms, distinguish grounded push-off from airborne swing, and avoid rocking or sliding feet. Build a side-view master for a true profile.

For work emotions and completion, see [emotional work and completion](references/emotional-work.md). Drive work with `workVariants`, `workLabels` and clips, keeping `working` for reduced-motion and older packages. The host or user explicitly sets `done`. Work emotions never complete the business task. Preserve sole, clothing and prop joints. Make frantic rushing, frustrated rework and dejected persistence distinguishable at 96–137px. New performances need more than 2–5° wrist/head twitches.

Author each idle pool separately. Choose occupation-specific habits rather than applying a common wave-and-stretch set. Randomize that character's `idleVariants` with varied intervals and no consecutive repeats. Generate preview buttons from `idleVariants` and `idleLabels`. Design anticipation, main action and follow-through. Delay ears/leaves/hats slightly. Seam loops and clear confetti or petals between celebrations. For sitting changes, see [seating](references/sitting.md) and update sitVariants, sitLabels, seating.hipAnchor, playback and preview together.

## Implementation and integration

Read the [package contract](references/character-contract.md). `assets/office-character.js` is a Web Component with Shadow DOM, Web Animations API and data-driven clips. `assets/example/` contains a complete original sample.

1. Use semantic SVG layers and outer animation groups around joints to separate CSS transforms from art placement. Put eyes under face, accessories under torso, and keep sole anchors fixed.
2. Separate facing, state pose and loop motion. Blend quick switches from the current frame, cancel old callbacks, and isolate IDs and random timers for multiple instances.
3. Run the idle scheduler only in idle and the work scheduler only in working. After 2–3 complete work loops select a different variant. Use a pausable animation clock and cancel stale callbacks at transitions. Provide a static base work pose for reduced motion, pause/resume, offscreen/page-hidden pause, teardown and a repeatable random seed. Run `doneVariants` independently, continually selecting nonconsecutive finite clips on a pausable clock. Do not switch back to idle/working when done. Only idleVariants automatically return to idle. Cancel work scheduling on completion. Reduced motion shows the final done pose.
4. Deliver a static SVG, JSON manifest, player and a preview with selectable states. Load the manifest through the web player. Existing SVG-only loaders need an adapter. If an old index only supports five SVGs, keep the existing entry, add the new player separately and verify it.

## Validation

- For new characters run `python3 scripts/validate_character.py --strict <character.json>` for nine states, four independent pools, seat anchors, paths, layers and tracks. Omit `--strict` only when checking a legacy five-state migration.
- Build the project and exercise all states in a browser. Watch at least three full celebrations, verify work excludes completion, and check emotional reset, both walk-to-front transitions, idle randomness, pause/resume, rapid switches, two instances and reduced motion.
- Inspect screenshots at map size and intermediate animation frames for detached limbs, clipping, intersections and sliding feet. Report playback checks only if performed. If a browser is unavailable, deliver the preview and state what remains unverified.
- Provide the skill location, usage example, preview entry point, integration steps and objective check results.

Example user request: `使用 $office-character-studio 做一只爱摸鱼的奶茶水獭，随机待机至少三个动作，左走、右走、含疯狂/抓狂/emo 的随机工作、犯困与独立搞定了，接入当前展示页。`

## Project and host compatibility

Calibrate the frame and visible subject independently with natural proportions. Computer areas have no member cap. A busy member can keep working while the host creates a clone with an independent instance ID/seed, colored foot ring and number. Keep the original SVG master. The host handles navigation, flying carpets, springs and slide movement. Enter the slide sitting and exit idle. A new move must cancel prior callbacks. The character component's animate method is an internal helper. External WAAPI uses a wrapper or Element.prototype.animate explicitly.

When CREATION.md is present, read it first along with the [Omni AI host contract](references/wanwu-app.md). Produce the publishable character/scene package requested by the host.
