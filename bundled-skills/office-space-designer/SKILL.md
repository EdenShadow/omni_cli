---
name: office-space-designer
description: Create or edit editable tile-based Omni AI project spaces, floor plans with doors, meeting and executive rooms, workstation capacity, furniture, animated props, front-facing announcement/canvas/Skills boards, device appearances, member clones and interactive mechanisms. Use for scene generation, theming, layout edits and individual props.
metadata:
  version: "1.3.25"
---

# Project space designer

For Chinese-facing content call the space “项目” and the people “成员”. Retain technical names such as office.json and officeAsset for saved-data compatibility. Follow the [host contract](references/wanwu-app.md). If CREATION.md is present, read its output paths and runtime contract first.

## Build an editable space

Default to legible, lived-in pixel-game artwork. For explicit DIY or a requested visual style, read [creative direction](references/creative-direction.md) and follow the user's reference. Standard pixel art uses orthogonal tiles, stepped contours, flat colors and simple shadows. Give objects visible top and side thickness: desk edges and legs, monitor housings, sofa cushions and arms, shelves, walls and platforms. Use value changes, highlights and stepped contact shadows. Keep information panels front-facing, giving only their frames thickness and shadows. Do not generate the entire scene with image2.5 or another image generator, or use a reference image as the background.

Grid cells control layout and collisions. DIY art can use separate wall and floor SVGs, smooth outlines and original furniture SVGs with semantic kinds and seat anchors. Change actual silhouettes and materials to match the visual direction. Read [grid and modules](references/map-art-and-regions.md). Start with `assets/pixel-project.json`, adjusting furniture, placement, palette, leisure areas and decoration. A forest library, a space station and a beach cottage should look distinct. Use references for theme, color and layout intent.

Output editable office.json. The host renders background.svg from modules. Standalone commands:

```sh
node <skill>/scripts/render-project-scene.mjs output/office.json output/background.svg
node <skill>/scripts/validate-office.mjs output/office.json
```

When editing, preserve module IDs, project data and device/member identities. Keep original legacy image scenes recoverable during conversion. The host displays a grid fallback without deleting the old art. Leave account, device and session databases intact.

## Local replacement

For LOCAL REPLACEMENT MODE in CREATION.md, read output/office.json, PREVIOUS_OFFICE.json and EXISTING_FURNITURE.json. Identify each requested object's **existing ID**. Redraw only the specified floor, wall, sign, light or prop. Edit its svg in place and change name/color if necessary. Preserve ID, kind, position, dimensions, assetId, seats, physics, behavior, trigger, animations and data-part anchors. Use references only for the requested region.

Save both output/office.json and output/replacement-targets.json. For a single data-room plaque, for example:

```json
{"version":1,"moduleIds":["原数据室门牌ID"],"roomIds":[],"surfaces":[]}
```

All arrays are required and at least one target must actually change. moduleIds names explicitly selected existing objects. roomIds selects room/door materials. surfaces accepts floor, walls, boards.announcement, boards.canvas and boards.skills. Use theme only for an explicitly global palette change. For one plaque leave roomIds/surfaces empty. For flooring change the effective appearance.floorSvg when present, preserving separate rugs. For a rug use its moduleId. Preserve animated SVG parts. Never expand scope to pass validation.

Lock scale, rooms, doors, board bounds, reserved workstations and every object's position, size, count and interactions. Avoid replanning tools. The host applies the scoped difference to the latest layout, preserving furniture moved during generation. Compare against the master for unrelated changes. Use layout redesign for geometry or size, and prop editing for behavior. For legacy STYLE-ONLY EDIT MODE change only the specified material, color and SVG appearance with geometry and interactions locked. It needs no new targets file.

## Floor plan and scale

For capacity, rooms, glass/wood partitions, doors and wide/deep plans, read [floor plans](references/floor-plans.md). Extend the host-prepared master with real floorPlan rooms and door openings. Verify routes from entrance to each room and station. Reserve at least 30 accessible, nonoverlapping positions for a 30-person brief. For two computers per room, specify workstations:2 per room and fit two full stations and circulation inside each. Record room names, wall and door materials and actual size differences in the data.

New scenes start at 50×32 cells. Choose density for workstation count, fittings and legibility. For “太空、紧凑一点、提高空间利用率” tighten layout and wasted space. For “保持/保存缩放比例” retain scale and object size. Choose suitable dimensions without requiring a percentage. If supplied, identify its reference and check at the actual initial viewport. Preserve layout for color or local material edits. See [scale and materials](references/spatial-design.md).

The perimeter may reach the scene edge. Doors open into interior corridors, and thickness and decoration stay on visible ground. Room names are metadata. For requested plaques or signs, create a movable custom prop with a designed body and escaped SVG text/tspan. Rooms can be moved as units with their walls, doors, fully enclosed fittings and workstations. For a rug, carpeting or better floor texture, read [textiles](references/textiles.md). Distinguish separate rugs from whole flooring. Make edging and material detail visible at normal zoom.

## Computer appearance

For ordinary session requests to redesign one device, first use wanwu-skills-sync references/device-workflow.md to find the device and prepare the job. The execution computer may differ from the target.

In DEVICE APPEARANCE mode, read [device appearances](references/device-appearance.md) and output only `output/device.json` and `output/device.svg`. A device or clone can be a standing digital worker. Expand art or animation bounds as needed. Add a separate outline list icon only on request. A desk is optional: consider a UFO, cloud, bouncing ball or robotic arm. Static is the default. For requested motion use schemaVersion:2 animations.idle / animations.working controlled tracks for scrolling text, bouncing figures, floating and work-state changes. Use existing artwork as the editable master. Preserve the actual device's identity, name, sessions, placement and hardware. The host previews changes, shares them on application and can restore the default.

## Single props

SINGLE PROP mode produces only `output/prop.json` and `output/prop.svg`. Read SCENE_CONTEXT.json for scale and palette, and design a recognizable object from the user's prompt and references.

Example manifest: `{"schemaVersion":1,"kind":"prop","name":"道具名","art":"prop.svg","width":4,"height":3,"walkThrough":false}`. Width and height are integers from 1 to 12. Flat rugs can set walkThrough true. Use a transparent background, default front-facing pixel contours, or the user's DIY style with smooth curves, linework or paper shapes. Match footprint, seats and contact points. Use reference shapes and colors without embedding the original or generating a full scene image.

Use a numeric SVG viewBox and inline svg/g/path/rect/circle/ellipse/line/polyline/polygon/defs/clipPath/title/desc elements. Set colors on shapes. No authored style attributes/tags, scripts, SMIL, external links or images. Explicitly requested lettering on plaques or signs can use escaped text/tspan and system fonts.

- For persistent animation group moving parts under `g[data-part]` and declare `animations` in prop.json. Read [local animation](references/prop-animation.md) for waves, fountains, rotations, flickers and similar motion. Run `node <skill>/scripts/validate-prop.mjs output/prop.json`.
- For seats add `seats:[{"x":50,"y":68}]` at actual cushion/hip locations, 5–95 percent in each dimension, up to eight. For “长椅可坐 3 人” draw three seats with three distinct anchors (e.g. x=20,50,80) and independent occupancy. Use `seats:[]` for non-seating props.
- For kickable balls add `physics:{"kind":"kick","distance":4,"duration":700}`. The host handles friction, rolling and collisions. Preserve these fields in the placed module. The host also manages previews, snap, duplication, seating and shared placement. Interactive creation requires application by the user. When a project @Bot request explicitly asks to place the prop, preview and apply using the sync skill's scene workflow without asking twice. For a backpack-only request, save only.
- For fireworks, confetti or lights, include a real click trigger such as `trigger:{"event":"click","effect":"fireworks","radius":3,"cooldown":8000,"duration":4000,"colors":["#efba55","#b491e1","#72bca6"]}`. Effects are fireworks/confetti/glow, radius 1–5 cells, duration 1000–6000ms, cooldown at least duration and at most 60000ms, and 1–4 six-digit hex colors. The host checks proximity and that the member has stopped, shares cooldown and plays a synchronized timestamp/seed. Keep static art in the SVG. Persistent `animations` and click `trigger` may coexist without executable code. Interactive generation saves to the project backpack. Members can place repeated copies and save the layout. @Bot follows the requested placement or storage.
- For roaming, flying, pathfinding, low-battery return and dropped items, read [autonomous props](references/prop-behavior.md). Use `behavior.movement` with optional `behavior.trail.onTouch` / `onTimer`. Set `emotion:"pranked"` for temporary reactions. The host handles movement, return, one-time shared effects and emotions. Preserve full static SVG fallback. Read SCENE_CONTEXT.json.navigation and run check-prop-behavior.mjs to check stops, reachable routes, first drop and return. Configure the actual emotion, not just a floating “被整了” label. Side-facing art declares facing for host orientation.
- For existing scenes preserve every custom module's id, svg, assetId, seats, physics, trigger, animations, behavior and walkThrough. User placements may be fractional. Modify requested modules only. Replanning must arrange already placed furniture from EXISTING_FURNITURE.json and PREVIOUS_OFFICE.json. Group sofas/rugs/tables, reuse appropriate desks/shelves in offices, distribute plants, and place pools and fireworks in reachable shared areas. Avoid a single row or pile along the bottom. Leave unplaced backpack items stored. Preserve positions for material-only changes.

## Front-facing boards

For upper walls, panel backgrounds/frames or seasonal themes, read [board appearances](references/board-appearance.md). Use separate wallSvg and boards layers. Preserve board positions, real content and buttons. Keep upper-wall decoration off the lower floor.

Provide all three announcement, canvas and Skills boards as screen-parallel rectangles without skew, rotation or perspective. In standard scenes each is at least 18% wide and 16% high within the top 32% wall region. With floorPlan the wall is 9 rows, boards at least 6 cells high without overlap. Host HTML supplies real titles, announcement summaries, canvas/skill previews and edit/expand actions. Render text via React or textContent, clip overflow and respect actual sync capabilities.

Default to aligned tops at y=5.5%, height=24.5% and bottoms at 30%. This leaves floor and device space. Skills shows three columns by two visible rows and scrolls for more. Keep titles and add controls fixed, labels below icons limited to two lines. Provide sufficient height even in custom scenes.

## Devices, members and extensions

Use real bound devices from the host. Reserve nonoverlapping accessible workstations for the requested capacity without inventing devices or locking manual placement. Users may freely overlap items, use walls or doorways and save. Seek free space for new devices and backpack props, but permit insertion and manual repositioning when crowded. Existing overlap must not block additions. Preserve stable IDs. Keep expressions readable and different body proportions natural. Reference character frames around 100–130 world units and desks 180–210.

Sort depth by foot Y. The character player controls local animation. The host moves, navigates and seats. Cancel old paths and callbacks on task changes. Work clones use separate IDs/seeds, colored foot rings and numbers. Real sessions drive their states. On completion they celebrate and disappear in smoke while the original remains. Sitting/play and continuous celebration are separate from work.

Group devices, leisure and activity by purpose. Do not add an individual chair at every computer or place every mechanism at once. Retain sofa seating, wall/tree avoidance, springs, flying carpets, slides and fireworks. See [prop interactions](references/playground-props.md) and [runtime contract](references/runtime-contract.md). A new module kind needs rendering, validation, collision and interaction support. Controlled animation is not a full physics engine. Store unplaced player props, migrate old layouts once, retain localStorage, devices, boards and existing content.

## Verification and delivery

Validate grid bounds, connected paths and the readability/orientation of all three boards. Test varying device counts, adding devices, navigation to computers/sofas, clone depth and immediate announcement updates. Check regular/narrow browser windows, distinctive generated themes, builds and relevant tests. Supply viewable pages/assets and screenshots. When syncing Claude/Codex inspect project and personal skill directories and retain extra files. The `assets/starter/` legacy demo cannot replace the Omni AI pixel-grid contract.

For @Bot scene operations follow wanwu-skills-sync references/scene-workflow.md. Support prop/character/office/action, saving to backpack, retrieving existing props, automatic size and free space, and binding entries by canvas ID or exact name. For a requested rearrangement use scene-prepare --kind office --layout auto and continue from the master. Preserve existing canvasId values. If placement fails, use structured question input for backpack versus layout adjustment. A chat post does not save an item to the backpack.
