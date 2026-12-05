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
