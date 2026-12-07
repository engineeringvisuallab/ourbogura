# HANDOFF: OUR BOGURA REAL ROADS (2026-12-04)

Language: English. Update this file when a road rule changes. Roktim writes in Banglish; his own words are quoted.
Water (rivers, ponds, from KMZ): see HANDOFF_OURBOGURA_WATER.md. The old shapefile river is gone.

## Pipeline (run in this order)
1. `python3 tools/make_bogura_highway.py <osm-orig> <osm-new> src/bogura/BoguraAdminData.ts`: highway carriageways, service lanes, bazar flyovers.
   Reads `src/bogura/roads/BoguraOverpassData.ts` (service lanes are also made along overpass bridges).
2. `python3 tools/make_bogura_roads.py <osm-new> <tiles out>`: numbered real roads -> `src/bogura/roads/BoguraRoadData.ts` + tiles.
   Corrections by road number: `tools/bogura_road_edits.json` (delete / reshape / add). Numbers are kept in `tools/bogura_road_numbers.json`.
3. `python3 tools/make_bogura_overpasses.py <tiles out>` -> `src/bogura/roads/BoguraOverpassData.ts`.
4. Copy the tiles to `public/data/osm-roads/`, `npx tsc --noEmit`, look in the game (key 3 = road numbers).

## Road sections (Roktim's real data)
- Dhaka - Bogura - Rangpur highway (N5), from the outside in: slope up to 5 m ("kom o hote pare") | service lane 5 m | gap 3 m (2.5 - 3,
  sometimes none) | carriageway 10 m | median 1 m (varies) | carriageway 10 m | gap | service lane | slope.
  The service lane is at the SAME level as the carriageway; the slope is outside the service lane. No slope at bus stands (town level).
- Bogura - Naogaon road: 10 m. At the thana bus stands (Dhupchanchia, Santahar) 4 lanes + a service lane each side, 80 m widening tapers.
- Highway median (Roktim's N4 photo): grass / earth between two black-white kerb lines, steel guardrail in the middle, WHITE lines
  (no yellow). Between a carriageway and its service lane (or, in town, a side road running along it): black-white kerb + guardrail.
- City divided roads (Sherpur / Rangpur / College / Santahar Road): red-white median kerb with trees.
- Town main roads: footpath (2 m, kerb 18 cm) from the real asphalt edge; the ground under it is the road's own level.

## OVERPASS DESIGN STANDARD (Roktim 2026-12-04, Shimabari photos) - USE FOR EVERY OVERPASS, NOW AND IN FUTURE
"sob over pass e amon design hobe future a"
- The MAIN LANES go up and over the cross road on a bridge (deck slab, parapets, pier rows clear of the road below, abutment walls).
- The approaches are NOT earth slopes: both sides are vertical RHD reinforced earth WALLS (concrete panels) with a low parapet on top
  ("shimabari over pass alada akta structure").
- The SERVICE LANES stay ON THE GROUND ("service lane to groundei"): they run beside the wall at the foot, pass beside the bridge and meet
  the cross road at grade. Before the overpass the main lane and service lane are side by side; the main lane rises, the service lane does not
  ("main lane upore diye jai r service ta pase diye").
- The cross road under the bridge stays at grade.
- Code: `RoadLift.overpassRaise` (main lanes OV_H 8.5 m, approach grade 4 %; service lanes blend down to 0.3 m),
  `OsmRoadLayer.overpass` (bridge structure), `OsmRoadLayer.approachWalls` (walls, parapet, slab strip at road level).
- Places: found automatically (a highway bridge 15 - 75 m long with a road crossing under it or two road ends meeting under it). 6 now:
  Shimabari (13400, 31917) + 5 others to be checked in the game.

## Traffic (Roktim 2026-12-04)
- CNG: green body, black hood. Buses only on highways (few in town). No rickshaw / CNG on a highway carriageway outside town.
- Service lanes: rickshaw and CNG; car / jeep very rare. Village and other small roads: few cars / jeeps.
- Code: `TrafficManager.pickSpecOsm`, `osmAllowed`.

## City mors
- SATMATHA (done 2026-12-04, Roktim's 3 photos): round island at the centre of the seven-road junction pad (8.8, -2.2): paver ring r 8.2 m (16.3 m across, measured on Roktim's satellite image with its scale bar)
  with a yellow kerb and orange seats, white wall r 6.9 m with a steel railing, river-stone garden with hedges, monument (tiled pedestal +
  4 wing walls, black column, bowl + white globe lamp). Code: `OsmRoadLayer.satmatha`.
  Satmatha is one big open junction (pad about 65 m across, every arm flares into it) and the town roads that meet there are at least
  9 m wide (`make_bogura_roads.py` SATMATHA, at_satmatha). No yellow lines anywhere in Bogura (white only). Buildings stay 45 m clear (other thread).
- Matidali and the other 4 mors: wait for Roktim's images.

## Open
- Shimabari west service lane: a piece made from an old village road still bends in plan near the wall (check in the game).
- OVERPASS = SEPARATE STRUCTURE (Roktim, Shimabari): in the ground zone (ramps + 100 m, fading over 150 m more, 80-230 m to the side)
  every road except the main lanes lies on the ground (`RoadLift.overpassGround`): bus stand, service lanes, side roads. Only the main
  lanes rise. The terrain MESH stays on the ground under the ramp (`setRoadLiftMeshMode` in chunk.worker; the 4 m lattice smeared the
  8 m drop over the service lane as a wavy band); heightAt on the main thread still has the ramp, and `approachWalls` adds a full
  carriageway deck collider. Use this for every future overpass.
- Satmatha: roundabout ring R 11.5 m + links from every road end within 30 m (make_bogura_roads.py), island colliders (paver ring,
  garden). City roads: per point `townAt` -> ground level (0.25-0.5 m) for normal roads and service lanes.
- PAVEMENT = PLANE (Roktim): on a road the ground is exactly the road surface S (TerrainGenerator.sample: no 0.35 m micro relief under
  the pavement); RoadLift.roadSurfaceAt takes the NEAREST segment's own plane (a max over a bend's segments tilted it). Highways and
  service lanes: 30 smoothing passes (overpass ramps pinned), level changes at 2.5 % (HWY_RAMP).
- SATMATHA FLAT: `satmathaPad` (BoguraAreas) levels the mor + 100 m (blend 60 m) at DEM + 0.35, applied after the roads too.
- The 5 other overpasses are not checked by eye yet.
- AI cars still drive straight across the Satmatha pad (no roundabout routing yet); the island is solid. Engineering sites not wanted; mall / library / thana parked.

## 2026-12-06 Step 1: shoulder, lighter asphalt, overpass ribbon (Roktim: "asfault er color ta r aktu halka hobe", "flyover gular jaigai embackment er jaigai road gound a pore ase", "road er pore 3m kore sholder ... village road er jonno 1-1.5m sholder")
- SHOULDER (gravel strip beside the asphalt, then the embankment slope): highway / zila / town road 3.0 m, village road 1.25 m, service lane 0.3 m (unchanged).
  The converted data cannot be regenerated here (make_bogura_roads.py refuses an input with r:1 lines, the original OSM files are not in the repo), so
  `python3 tools/patch_bogura_shoulders.py` patched the tiles (`k` = `a` + shoulder) and `BoguraRoadData.ts` (`sh`) in place (safe to run twice).
  `make_bogura_roads.py` (SHOULDER, SEC_HWY, SEC_CITY, NAO) and `BoguraRoadNet.SHOULDER` have the same numbers, so a later full run matches.
- ASPHALT colour lighter: EVCity road shader `RoadMaterial.ts` and far-LOD `TerrainMaterial.ts` 0.27 -> 0.37; OSM layer `OsmRoadLayer.ts` ASPH_* about +0.07 each.
- OVERPASS RIBBON: the terrain mesh stays on the ground under an overpass ramp (RoadLift mesh mode), and the EVCity asphalt ribbon is laid on that mesh, so the main
  lanes lay on the ground inside the walls. Now `roads/OverpassShape.ts` (the profile, shared with RoadLift) -> `BoguraRoadNet.pointRaise` -> `RoadMesh` adds the raise
  to the ribbon of 'hwy' pieces (service lanes stay on the ground). On a ramp the highway shoulder is cut to 2.3 m (`BoguraRoadNet.segmentHalf`) so it stops before the walls (wall = asphalt edge + 2.6 m).
- NOT checked in the game (no browser here): `npx tsc --noEmit` is clean. Look at: Shimabari (13400, 31917) and the 5 other overpasses (asphalt on the ramp, no gravel outside the walls), a village road (1.25 m shoulder), a highway (3 m shoulder meets the service lane).
- NEXT (Roktim agreed): ONE road system. Put the 899 plain OSM lines + the KMZ local village roads (LOCAL_ROADS) into make_bogura_roads.py as numbered real roads, then remove `dropDuplicates` / `cutByReal` / `snapToLocal` / `joinLocalRoads`;
  OsmRoadLayer keeps only structures and furniture (footpath, kerb, median, rails, overpass / water bridge / flyover, Satmatha). Also open: junction ends that stop short (about 2600 ends 2 - 40 m from the next road).

## 2026-12-06 HIGHWAYS FROM KMZ CENTRE LINES (Roktim: "sob gula highway remove koro. highway gula ami dibo ... noagaon road and nator road taw")
- ALL old highways are REMOVED (`python3 tools/remove_bogura_highways.py`, safe to run twice): tile lines of class 0 (highways, bypasses, Naogaon / Natore roads, their bridges and
  flyover pieces) + service lanes (x 2 / 3) in `public/data/osm-roads/t_*.json`, and the `hwy` / `sl` roads of `BoguraRoadData.ts` (1663 tile lines, 324 roads).
  KEPT: the city divided roads (CITY_ROADS: Sherpur / Rangpur / College / Shantahar Road). Bogura - Naogaon, Natore, Rangpur, Joypurhat ... roads are GONE until Roktim gives their centre lines.
- NEW highways: Roktim gives a KMZ with the centre line -> `tools/highway/<name>.kmz` -> `python3 tools/make_bogura_highway_kmz.py` (re-runnable; its own output carries `g: 1` and is dropped and made again).
  Name / number of a file: `NAMES` in that tool (dhaka_bogura_highway = "Dhaka - Bogura Highway", N5; other files get HW-<file name>: add them to NAMES).
- SECTION (axis outwards, the real N5 data above): median 1 m | carriageway 10 m (centre 5.5 m from the axis) | gap 3 m | service lane 5 m (centre 16.0 m from the axis, same level as the road).
  Per highway: 2 carriageway lines (tiles: c 0, dv 1, w 10, r 1; BoguraRoadData: ONE divided `hwy` piece on the axis, sec [10.5, 0.5, 3.65, 2.2, 2]) and 2 service lane lines (tiles x 2, w 5; BoguraRoadData `SL-<no>-R` / `-L`, cls sl).
  The axis = Chaikin x2 smoothed KMZ line, resampled every 20 m (the KMZ line is hand drawn).
- OVERPASSES (Roktim: "overpass gula upore diye jabo"): the carriageway lines are split at every `BoguraOverpassData` overpass that lies along the highway (centre within 40 m), the part on the bridge
  gets `b: 1`; the service lanes stay whole on the ground. The overpass table itself is not changed.
- DONE: Dhaka - Bogura Highway (KMZ Dhaka_Bogura_Highway, Chandaikona (14590, 33941) -> (7431, 26125), 11.2 km, 2 overpasses: (13400, 31916), (11871, 30814)).
- NOT checked in the game (no browser here, no node_modules for tsc; the data files were parsed and checked by script). Look at: the carriageway + median + both service lanes, the 2 overpasses, side roads that
  stop at the OLD highway edge (they were cut for the old line: small gaps / overlaps on the new line), the places where the old highway was removed (no road there until its KMZ arrives).
- NOT done: no service-lane skipping in towns / at bus stands (the old tool did that), no bus-stand widening, no junction pads at the new highway; the numbered-road labels list (tools/bogura_road_numbers.json) still has the old H-xx keys (harmless).
- DELETED (Roktim runs `delete_old_highway_files.bat`): `tools/make_bogura_highway.py` (old OSM highway generator; it would bring the old highways back). Pipeline step 1 above is replaced by
  `remove_bogura_highways.py` + `make_bogura_highway_kmz.py`. `make_bogura_overpasses.py` looks for overpasses on OSM highway lines (now gone): do NOT run it; BoguraOverpassData.ts is kept as it is.

## 2026-12-06 Slope smoothness + overpass design (Roktim: "smoot hoy nai slope. triangle barate hobe. r overpass gula aktu monojog diye design koro")
- SLOPE: the 1:2 highway embankment looked faceted on the 4 m terrain cells. `ChunkLoader.vertsFor`: a chunk that holds a highway or a service lane (`BoguraRoadNet.bigRoadNearBox`, margin 40 m,
  result cached per chunk) is built with 256 vertices a side at LOD0 (2 m cells) and 128 at LOD1 (water chunks already did this). Other roads are unchanged. Cost: those chunks have 4x the triangles;
  if the laptop gets hot, lower the numbers in `vertsFor` (192 / 96). Not done: rounding the crest / toe of the slope profile in `RoadLift` (SIDE = 0.5) - do that next if it is still not smooth.
- OVERPASS (`OsmRoadLayer.overpass`, per carriageway bridge piece): deck 1.6 m deep = 0.45 m slab + deep edge beam + 4 girders under it; piers every ~18 m (was 10) with a 0.7 m cap beam under the girders;
  outer edge = concrete parapet + steel pipe railing (2 rails, posts every 3 m); where two carriageways run side by side (`net.onAsphalt` beside the deck edge) the two parapets are replaced by ONE
  concrete median barrier (0.95 m, flat top) with a street light pole every ~30 m (pole + double arm + 2 lamp heads, solid shapes only, no real light yet). The carriageway that runs along the
  overpass direction (BoguraOverpassData dx, dz) draws the barrier.
- APPROACH WALLS (`OsmRoadLayer.approachWalls`): RHD panel joints (dark thin lines, vertical every ~1.5 m, horizontal every 1.5 m) and a coping lip on top of the parapet. Colliders unchanged.
- `npm ci` + `npx tsc --noEmit` is clean. NOT looked at in the game (no browser here): check an overpass from the road below (girders, piers, clearance 8.5 - 1.6 m), from the deck (railing, median barrier,
  poles) and the walls; check the frame rate near the highway.

## 2026-12-06 Dhaka - Bogura Highway extended (Roktim: new KMZ Dhaka_Bogura_Highway_1.kmz; "nator bogura highway and naogaon bogura highway ogula remove korci ogula rakho" = those two stay removed, only this line is built)
- `tools/highway/Dhaka_Bogura_Highway.kmz` is now the new file (a longer version of the first one, same start at Chandaikona (14590, 33941)); the new end is (2188, 7321), near Majhira bazar. 31.4 km, 480 KMZ points, min radius about 180 m.
  `python3 tools/make_bogura_highway_kmz.py` was run again (replaces its own earlier output). 3 overpasses lie on it (6 carriageway bridge pieces).
- Still removed and NOT in any KMZ yet: Natore - Bogura highway, Naogaon - Bogura highway, Rangpur / Joypurhat and every other highway. Roktim adds them one KMZ at a time (put the file in tools/highway/, add its name to NAMES in the tool).

## 2026-12-06 Natore - Bogura and Bogura - Naogaon highways: ONE merged shape each (Roktim: "natore bogura k 1ta and bogura noagaon road k 1ta merged shape baniye rakho. kata kata na.")
- `tools/make_bogura_highway_kmz.py` now joins ALL LineStrings of a KMZ into ONE centre line (`kml_lines` + `merge_lines`): longest piece first, then the piece nearest to either end of the chain
  (flipped if needed), gap up to `JOIN_GAP` = 400 m. Any order / direction works. Pieces that stay farther than that are printed ("left out") and NOT used. Before, only the longest LineString was read, so a KMZ drawn in pieces came out cut.
  Tested on a copy of the Dhaka - Bogura KMZ cut into 4 shuffled / reversed pieces: the merged axis is identical (0.0 m difference).
- Result per highway = ONE `hwy` road in BoguraRoadData.ts (one axis) + 2 service lanes + 2 carriageway lines, as for the N5. The tile pieces (600 m chunks, bridge spans) are only internal rendering chunks.
- `NAMES` now has: `natore_bogura_highway` = "Natore - Bogura Highway" (N6), `bogura_naogaon_highway` = "Bogura - Naogaon Highway" (N507). Number labels are placeholders: Roktim can tell the real ones.
- NOT built yet: the two KMZ files are NOT in the project (tools/highway has only Dhaka_Bogura_Highway.kmz) and the old OSM lines were removed on purpose. To make them: put `Natore_Bogura_Highway.kmz` and
  `Bogura_Naogaon_Highway.kmz` into `tools/highway/`, then `python3 tools/make_bogura_highway_kmz.py` (re-runnable). The file name (lower case) must match the NAMES key, else the name becomes the file name and the number HW-xxxxxx.

## 2026-12-06 Lower roads + grass slopes (Roktim: "road gula ground a amon vabe fit koro jeno ground akdom smooth and road akdom smooth thake. highway te besi uchu hoye gese ... height 50% komiye road er 2 pase aktu grass ... jekhane age theke kom ase seta jeno nuchu na hoy")
- `RoadLift.baseRaise` = `lowerRaise(baseRaise0)`: every road raise above 1 m is halved but never below 1 m; raise <= 1 m (town streets 0.25 - 0.5, low village roads) is unchanged. Highway / service lane 3 - 7 m -> 1.5 - 3.5 m, zila 2 - 4 -> 1 - 2, village 1 - 3 -> 1 - 1.5.
  Overpass raise (`overpassRaise`, 8.5 m deck) is NOT changed.
- Embankment side slope of a highway / service lane: `max(0.33, lift / 8)` (was `max(0.5, lift / 5)`): 1:3 or flatter, 8 m wide at 3.5 m, so the ground blends into the road smoothly.
- GRASS on both sides: `TerrainMaterial` slope soil (brown earth) starts at slope 0.16 in Bogura (was 0.05), so the embankment (slope <= 0.11) is pure grass; steep ground still gets soil / rock.
- NOT checked in the game (no browser). Look at: a highway (height, grass slope, service lane level), a village road, a town street (must be unchanged), the 3 overpass ramps (the deck must still clear the road below),
  river crossings. Tune: `lowerRaise` factor 0.5 / floor 1.0 (RoadLift.ts), `0.33` and `/ 8` (slope), `0.16, 0.30` (TerrainMaterial.ts).

## 2026-12-06 Main lanes lower than the service lanes: fixed ("majer 2 ta road nichu hoice keno?" -> "same koro")
- Cause (measured headless with tsx + the real tiles, Dhaka - Bogura Highway at 4308/18788 and 4256/18680): `baseRaise0` returned the TOWN level (0.25 + 0.25n) for any point of a line with `L.town`,
  while a service lane only follows `townAt(x, z)` per point. So where an OSM line was flagged town but `townAt` was false, the main lanes sat at ground + 0.25 m (even a 3 m cut)
  beside service lanes 1 - 2 m higher. It was there BEFORE the 50% change.
- Fix: `if ((L.town && L.c !== 0) || townAt(x, z))` : a highway main lane (c = 0) follows `townAt` per point like its service lane. After: both spots are flat across main + service lanes (19.4 / 19.5 m and 20.5 m).
- Whole N5 scan every ~48 m: main lane vs service lane differ > 0.4 m at 10 of 262 places (was about 13 of ~130 at a coarser scan). Not looked at yet: probably the overpass / bridge ramps (by design) or junction pins. Check in the game.

## 2026-12-06 Overpass: flat ground + CC floor under the bridge (Roktim: "overpass a terrain o flat na, bridge and embankment smooth vabe mile nai. r bridge er nicher serface CC dhalai")
- Measured first (tsx + real tiles, overpass #6 at 13400/31915): the overpass road heights are the SAME as in the 2026-12-05 zip (deck 22.5 m, ramp down to 14.3 m), so the 50% road change did not break them.
  What was not flat: the terrain itself (DEM changes 0.5 m along the ramps + `TerrainGenerator.sampleGround` adds 0.35 m micro relief).
- `BoguraTerrain.ts`: `boguraDem` = raw DEM flattened on every overpass PAD: level = the DEM at the overpass centre, along u: half + 3 + ramp + 30 m, across v: 45 m, then an 80 m smooth fade
  (`PAD_CORE_U/V`, `PAD_FADE`). New `overpassPadWeight(x, z)`. Everything that uses `boguraDem` (road lift, area pads, trees, buildings, terrain) sees the same plane.
  After: ground is 14.02 m over +-300 m along the overpass at v = -40 / 0 / +40 (before: 13.6 - 14.4 plus noise).
- `TerrainGenerator.ts` line ~488: the 0.35 m micro relief is multiplied by `1 - overpassPadWeight`, so the pad is dead flat.
- `OsmRoadLayer.overpass()`: a cast-concrete (CC) floor under every deck piece (`CC_UNDER` 0xb3b0a8, deck width + 0.4 m each side, 1.2 cm over `ground()`, both faces), skipped where the ground is within 2 m of the deck (a ramp).
- NOT checked in the game (no browser): look at the 13 overpasses (BoguraOverpassData, 0 - 12): flat ground, concrete floor under the deck (the road below must lie ON it, not be covered), and the seam deck <-> ramp walls (NOT changed, still the old design:
  bridge piece width hw + 0.5 with parapets vs ramp deck e = asphalt + 0.8 with walls 2.6 m out). tsc is clean.
- Found, NOT fixed: on overpass #6 the main-lane road surface has a pit at u = +210 m (11.2 m vs 14.3 ground, 17.4 / 14.6 beside it; 11.4 in the old zip too) and a small dip at u = -90 (13.7). Probably the railway blend in `topAt` (`railDist`) or a pinned junction node. Tell Roktim; check next.

## 2026-12-07 New Highway.kmz: N5 extended, Bogura Bypass, Bogura - Rangpur, Bogura 2nd Bypass (Roktim: "kmz ata bosate hobe. tobe 2nd bypass ta 10 wide er road. tobe road er pore kisu jaiga o grass tarpore slope")
- Roktim's `Highway.kmz` (4 Placemarks) is kept in `tools/highway/source/` and split one file per Placemark into `tools/highway/` (the tool reads only the top folder):
  Dhaka_Bogura_Highway.kmz (REPLACED: 35.4 km, same start at Chandaikona, now ends at (757, 3651) near Banani), Bogura_Bypass.kmz (10.1 km, (613, 3524) -> (-1386, -4463)),
  Bogura_Rangpur_Highway.kmz (25.8 km, (-1360, -4575) -> (592, -29139)), Bogura_2nd_Bypass.kmz (15.8 km, (-1283, -4494) round the east side -> (1193, 4660)).
- Dhaka, Bypass, Rangpur: the N5 divided section (as above, + service lanes). Numbers in NAMES: N5, N5-BP, N5-R, BP2 (placeholders). Overpasses found on them: 3 + 4 + 1.
- BOGURA 2nd BYPASS = SINGLE section (`SINGLE` in make_bogura_highway_kmz.py): ONE 10 m two-way carriageway on the axis (2 x 3.5 m lanes + 1.5 m paved edge each side, sec [5, 0, 3.5, 1.5, 1]),
  no median, no service lane | 0.3 m edge strip (ribbon `sh`) | 3 m flat GRASS verge (tile k = 8.3, so RoadLift keeps the embankment top flat over it; terrain shader = grass) | grass side slope
  (RoadLift: max(1:3, lift / 8), about 5 - 9 m wide at 1.5 - 3.5 m height).
- New tile field `nt: 1` (OsmLine.noTown): the 2nd bypass stays on its embankment inside the town area too (332 of 787 axis points are in `townAt`; without it they dropped to street level 0.25 - 0.5 m with no slope).
- Measured headless (rolldown bundle + real tiles): across the 2nd bypass the surface is flat 0 - 8.3 m from the axis (1.7 - 3.2 m above the DEM), then drops 0.33 m per m. tsc clean. NOT looked at in the game.
- NOT done: the joins. Gaps as drawn in the KMZ: Dhaka end -> Bypass start about 190 m (Banani), Bypass end -> Rangpur start about 115 m and the 2nd bypass start about 100 m from them (Matidali), 2nd bypass north end (1193, 4660)
  vs the N5. No junction pads there yet (waiting for Roktim's mor images, like the other mors). Side roads still stop at the OLD highway edges.
