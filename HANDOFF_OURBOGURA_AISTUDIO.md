# HANDOFF: AI STUDIO AREA DATA -> OUR BOGURA (2026-12-22)

Language of this file: English. Roktim writes in Banglish. Update this file when a rule changes.

## Goal
Roktim designs real village / city areas with Google AI Studio (it accepts only text, image, PDF) from satellite + street view
screenshots. A chat then puts that data into the game so the area looks like the real place.

## Rules (Roktim)
- Reply in Banglish. One step per chat. Zip ONLY the changed files (same paths).
- If something already exists in the game (model, tree, bench, person ...), import and reuse it. Do not make a new one.

## Status
- DONE: `tools/make_aistudio_reference.py` (road reference; tested on a blank image, not yet on a real screenshot).
- DONE: the AI Studio instruction file `tools/aistudio/AISTUDIO_PROMPT.md`, and this handoff.
- NOT DONE: the converter `tools/make_bogura_ai.py`. No AI data has been merged yet. Build it with the first real area.

## Step A: reference files (before Roktim runs AI Studio)
Roktim gives the chat the game zip, `MAP.png` and P1 / P2 lat / lon. Read the pin tip pixels from the image, then:
`python3 tools/make_aistudio_reference.py <project> MAP.png px1,py1,lat1,lon1 px2,py2,lat2,lon2 <out>` (pip: numpy pillow pyproj)
Give him `MAP_REF.png` + `REFERENCE.txt` for AI Studio. Look at MAP_REF.png first: roads must sit on the real roads
(if all are shifted, the pins are wrong). MAP.png must not change between Step A and the merge.

## What Roktim gives the chat (per area, about 200 x 200 m)
1. The latest game zip (contains this file).
2. `areaNN.json` from AI Studio (several parts if it was continued).
3. The same `MAP.png` he gave AI Studio, and the lat / lon of pins P1, P2.
4. Optional but preferred: KMZ of roads and ponds / rivers drawn in Google Earth Pro (more exact than AI).
5. A few street view shots, to judge the look.
Missing 2 or 3: ask before doing anything.
Keep in `tools/aistudio/areaNN/`: the JSON, KMZ and a `pins.json`. Screenshots stay OUT of the game folder.

## Coordinates
- Game: x = UTM45N E - 739786, z = 2750212 - N. (0, 0) = Satmatha.
- JSON positions are [x, y] in 0..1000 of MAP.png (top-left origin): px = x / 1000 * width, py = y / 1000 * height.
- Pins: lat / lon -> EPSG:32645, then a similarity transform from the 2 pins (same method as `make_bogura_land.py`).
- Use the pin pixels and lat / lon that Roktim confirms, not what AI Studio read, if they differ.

## Check the JSON first (AI Studio can be wrong)
- Draw every item over MAP.png into a check image and LOOK at it. Fix or drop what does not match; tell Roktim what was dropped.
- Watch for: shifted positions, invented items, repeated ids after "continue", sizes that are impossible (house side < 2 m or > 80 m).
- Street view shows the front, colours, floors. The satellite image decides position and size.

## Merge (tools/make_bogura_ai.py, to be written)
| JSON | Game | Today |
| --- | --- | --- |
| buildings: tin_shed, red_tin, pucca_flat | land `houses` (x, z, L, D, yaw, kind) | works: kind 0 tin, 1 pucca 1 floor, 2 pucca 2+ floors, 3 red tin |
| fields, ponds, tree groups, built / bare ground | land raster classes 1..6 | works |
| roads | KML-style `roads` (w, surf, cls) | works; use the KMZ if given |
| shop_row, mosque, school, temple, market_shed, wall / roof colour, veranda, sign text | - | NEEDS CODE: look in src/buildings, src/bogura/town, src/bogura/land/LandLayer.ts for existing models first |
| single trees of a given kind | TreeKind (src/vegetation/TreeTypes.ts) | NEEDS CODE (land class 1 does not keep the kind) |
| poles, tube wells, haystacks, stalls ... | existing models where present | NEEDS CODE |

- Write the land part as `tools/land/AI<NN>.json`, same fields as `R01.json`, then regenerate `src/bogura/land/LandData.ts`
  from ALL `tools/land/*.json` (the writer is at the end of `main()` in `make_bogura_land.py`; reuse it, move it to a function).
- Overlap with an older patch: `landAt` takes the first patch ("AI.." sorts before "R.."), but houses of ALL patches are drawn.
  Remove the older patch's houses and roads inside the AI area, or there will be doubles.
- `city_frontage` turns tin houses near main roads into pucca. Do not apply it to AI patches: their type was seen in photos.
- Larger water (river, big pond): use the KMZ route in HANDOFF_OURBOGURA_WATER.md.
- Roads: HANDOFF_OURBOGURA_ROADS.md. Do not redraw a highway or a numbered road from AI data.

## Finish
- `npx tsc --noEmit`. Say honestly if the game was not run in a browser.
- Give the changed files zip, say where to look in the game, and update "Status" above.
