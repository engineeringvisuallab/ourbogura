# HANDOFF: OUR BOGURA WATER (rivers, ponds) FROM KMZ / KML (2026-12-05)

Language: English. Update this file when a water rule changes. Roktim writes in Banglish; his own words are quoted.

## What changed (Roktim 2026-12-05)
- The old river (Jamuna / Bangali, from a shapefile raster `Major_River`, not at the real place) is REMOVED completely:
  `RIVER_B64` is gone from `src/bogura/BoguraTerrainData.ts`, `boguraRiver()` is gone from `src/bogura/BoguraTerrain.ts`,
  `tools/make_bogura_terrain.py` and `tools/make_bogura_town.py` do not use it any more.
- Rivers and ponds now come ONLY from KMZ / KML polygons ("pore aro river add korle only kmz/kml dilei hoy").
  First file: `tools/water/Waterbody.kmz` = Korotoa River (1 polygon, 2469 points, about 1 km2) + 5 small ponds (Untitled Polygon).
  The Korotoa polygon is only a part of the river for now ("olpo"): more will be added later.

## How to add more water (the only steps)
1. Put the KMZ / KML in `tools/water/` (any number of files, polygons; holes = islands).
2. `python3 tools/make_bogura_water.py <ourbogura folder>` -> `src/bogura/water/BoguraWaterData.ts`  (needs numpy scipy shapely pyproj).
3. `python3 tools/make_bogura_town.py <ourbogura folder>` -> buildings keep 30 m clear of water (BoguraTownData.ts changes only where water is).
4. `npx tsc --noEmit`, look in the game. Nothing else.
Kind of a polygon (rules in the tool, `KINDS` / `RIVER_AREA`): name has river / nodi / khal / canal, or area > 150000 m2 -> river; else pond.
Force it with a name prefix: `river: Karatoya` or `pond: Shimabari pukur`.

## Profile (Roktim's numbers; change them in `tools/make_bogura_water.py` RIVER / POND and run again)
- RIVER: the ground stands 4 - 8 m above the water (bank; was 8 - 15 m, too high, Roktim 2026-12-05 after seeing it in the game), the water is 5 - 10 m deep. Both vary slowly along the river (noise, 900 m).
- POND: bank 2 - 3 m, depth 2 - 4 m, one fixed value per pond, corners rounded (10 m).
- The polygon is the WATER EDGE. Inside: the bed goes down 1:2.5 (smoothstep) to the depth. Outside: STEEP bank, it reaches the natural ground within 3 - 5 m horizontal (4 m bank -> 3 m, 8 m bank -> 5 m; `bankRun` in BoguraWater.ts).
- Water surface = the ground in a 20 - 150 m ring round the water, smoothed 350 m along the river (so it runs gently downhill), minus the bank height.
  Water level is now about 8 - 14 m, bed above sea level.
- Flow: along the channel, downhill, 0.8 m/s (river); ponds still.

## Code
- `src/bogura/water/BoguraWater.ts`: `boguraWaterAt(x, z, hit)` (pure, worker safe; far from water = one hash lookup) and `waterGround(g, hit, res)`.
- `src/bogura/water/BoguraWaterData.ts` (generated): SDF 4 m in 256 m tiles (only tiles near water), coarse 16 m level / bank / depth / flow.
- `TerrainGenerator.sampleNatural` (Bogura branch): calls both. Roads, pads and buildings are planned after it, as before with the old river.

## Open / check in the game
- Roads that cross the river WITHOUT an OSM bridge line get an embankment over the water (roadSurfaceAt fills it); check every crossing (N5 etc.).
  OSM bridge lines get no embankment, so the river passes under them; the bridge is at ground level, so the river valley under it is 8 - 15 m deep.
- Railway crossing: not checked.
- Banani Bypass Mor pad blend zone comes within 25 m of the river bank: check.
- Land layer (satellite colours, `skip` polygons in `make_bogura_land.py`) is not changed.


## 2026-12-05 (2): smooth banks, automatic water bridges, steel rail bridge, colour layer removed (Roktim)
- SMOOTH BANKS: the bank was a 3 - 5 m wall and the 4 m terrain lattice cut it into triangles. Now the bank run is about 1:2 (`bankRun`: 4 m bank -> 8 m, 8 m -> 16 m, max 18 m)
  and chunks that hold water are built finer (`ChunkLoader.vertsFor`: LOD0 256 verts per side = 2 m, LOD1 128; `boguraWaterNearBox`). Everything else is as in Config.lod.
- WATER BRIDGES: `OsmRoads.splitWaterBridges` (runs in buildTile): an OSM bridge line that really spans water gets `wb`; a non-bridge road that crosses water is cut
  into dry | bridge (18 m past the water on each side) | dry. Numbered real roads (`real`) are not touched (only 2 touch the water, barely).
  `OsmRoadLayer.waterBridge` draws it from the reference photo: concrete deck + footpaths, RED posts + WHITE rails, curved street lamps every 30 m,
  pier rows (3 columns + cap beam) every 18 m down to the river bed, abutment walls, deck collider + railing colliders. Deck level = highest ground of the first / last ~24 m.
- RAILWAY over a river: `RailTrackLayer` where the bed is > 2.6 m above the ground: Warren steel truss (chords, posts, diagonals, cross struts, deck plate) on concrete piers.
- COLOUR LAYER: the satellite-colour ground drape of the land layer is OFF (`GROUND_DRAPE = false` in `LandLayer.ts`). Houses / trees / local roads of the land layer stay.
- Check in the game: bridge deck height vs the road next to it (a step?), pier look in the water, truss clearance for trains, frame rate in the finer chunks.


## 2026-12-05 (3): bridges = real crossings only (Roktim)
- No rule turns ordinary roads into bridges any more. Only the real OSM bridge lines near water are marked `wb` (`OsmRoads.markWaterBridges`).
- `OsmRoadLayer.drawWaterBridges`: ONE bridge per crossing (all touching OSM pieces together): straight flat deck between the two farthest ends, own asphalt + lane lines, then `waterBridge` (red-white railings, lamps, piers, abutments). The plain OSM pieces of that bridge are not drawn (`line()` returns for `wb`).
- Deck level = highest natural ground beside the bank (`planWaterBridges`). Fixed: water mesh index overflow with 256-vert chunks (`buildWater` now Uint32).


## 2026-12-05 (4): new KMZ + pond trees (Roktim)
- `tools/water/Our_Bogura.kmz` replaces `Waterbody.kmz` (it has everything of it): Korotoa River (bigger), Bangali River, Khal, 7 ponds. Tool run: make_bogura_water.py + make_bogura_town.py. DELETE the old `tools/water/Waterbody.kmz` (two files would double the water).
- POND RING TREES (`TreePlacement.pondTree`): a pond (bank <= 3.6 m) gets trees 1.5 - 11 m outside its edge, about every 2nd cell: coconut 45 %, banana, date, palmyra, broadleaf, a few bamboo. Not on roads / houses.


## 2026-12-05 (5): Jamuna chars, KMZ overpasses, extras (Roktim)
KMZ `Our_Bogura.kmz` (new) = Waterbory (Jamuna, Korotoa, Bangali, Khal, ponds) + River Char (9 Green sandy, 4 Sandy) + Highway Overpass (9 Bridge, 17 Embankment) + Important Features (Bogura Markaj Mosjid). Roads / Railway folders are empty.
Run order: `make_bogura_water.py` -> `make_bogura_chars.py` -> `make_bogura_overpasses_kmz.py` -> `make_bogura_extras.py` -> `make_bogura_town.py` -> `npx tsc --noEmit`. Delete `tools/water/Waterbody.kmz`.
- CHARS (`tools/make_bogura_chars.py` -> `BoguraCharData.ts`, `BoguraWater.ts` boguraCharCode / boguraGreenCharLand, `waterGround` takes max(river bed, char)):
  Roktim: char depth 60 % LESS than the river (depth at the polygon edge = 0.4 x river depth); 2 kinds: sand only / green (grass, trees, a few houses); chars NOT all alike, gentle slopes that merge with the water, no steep wall.
  Each char has random slopes (outside run 40 - 180 m, shore run 1:18 .. 1:60), noise-warped shore, own top height (sand 0.4 - 1.4 m, green 1.6 - 3 m), 1 low sand shoal under water. Steepest cell slope 1:7 (thin chars only), 95 % gentler than 1:18.
  Code per 4 m cell: -128 none, -100..0 = bed at code/100 x depth below water, 1..127 land 0.05 m. Green chars: `TreePlacement.charTree` (broadleaf, bamboo, banana, coconut, date, palmyra; denser on the high middle).
- WATER TOOL: fine SDF is now a raster (even-odd scanline fill + scipy EDT in 512 blocks, error <= 2 m) so the 25 x 51 km Jamuna works; flow direction is computed on the 16 m grid. Expect a big BoguraWaterData.ts (Jamuna tiles); about 6 km of the Jamuna lies east of the DEM (ground is held flat there).
- OVERPASSES (`tools/make_bogura_overpasses_kmz.py`): each Bridge polygon = one overpass (long axis, length). The 5 OSM-detected ones are kept unless a KMZ bridge is within 350 m (4 Matha replaced). 4 OSM ones stay (z = 38 km, 34.7 km, -33.6 km).
  Check in game: tiny ones (16 m, 26 m, 30 m) get the full 8.5 m / 4 % ramp (212 m each side); 3 Matha Railgate = 553 m; Embankment polygons are NOT used yet (ramp length is still the global OV_GRADE).
- EXTRAS (`tools/make_bogura_extras.py` -> `BoguraExtraData.ts`, added to BUILDING_PLACEMENTS in Placements.ts): 70 houses on green chars (tin, semi-pucca, mud hut, bamboo hut), EVCity mosque at Bogura Markaj Mosjid (polygon 31 x 62 m is smaller than the 48 x 52 m model: overhangs).

## 2026-12-05 (6): Jamuna in the game, KMZ overpasses redone (Roktim: "sob e bosate hobe", ground stays at ground, only a separate Shimabari-like structure)
- `make_bogura_water.py` has NO shapely / pyproj any more (own UTM, raster SDF in row bands, ponds rounded by an opening, coarse SDF at 16 m for the Jamuna). Regression on the old KMZs: SDF mean diff 0.9 m, level 0.01 m. Only folders that are not River Char / Highway Overpass / Important Features / Roads / Railway are water.
- Jamuna: 447 km2 polygon, 7971 tiles, 6295 of them "deep" (no SDF stored, WATER_DEEP, runtime SDF_OFF). BoguraWaterData.ts is about 25 MB: if the game is slow to start, tell me and I cut the Jamuna to the DEM box / use bigger coarse cells.
- Overpass entry = [x, z, dx, dz, half, ramp, H]. From the KMZ: bridge polygon = deck (axis, length), Embankment polygons = ramp length (far end of the polygons beyond the bridge), H = min(8.5, ramp x 4 %) >= 3.2 m. Ramps: 4 Matha 330 m, SZRMCH 342 + 160, Shimabari 246, Untitled 172 (6.9 m), B-Block 247, 3 Matha Railgate 363, Mokamtola 212 (no embankment: default), Mohasthangar 297. RoadLift.overpassRaise / overpassGround use them (linear ramp, ground zone = half + 3 + ramp + 100 m, then fades).
- The highway at (11871, 30814) was not a bridge in OSM: tools/make_bogura_overpasses_kmz.py split its 2 carriageway lines and set b = 1 on the middle part (public/data/osm-roads/t_2_6.json). Other KMZ bridges already lay on OSM bridge lines.
- NOT verified in the game: floating / tilted buildings next to ramps (screenshots 5, 6), the water bridge step at (1489, 5720) (water-bridge code, not the KMZ overpasses).
