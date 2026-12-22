# Our Bogura: updating the map from satellite images

The images themselves never go into the game. They are only read by the tools, and the tools write numbers into the code.

## Coordinates

- Game grid: X = UTM45N easting − 739786, Z(game z) = 2750212 − northing. (0, 0) = Bogura Satmatha.
- In the game display: X = east, Y = north (= −z), Z = height.
- Esri / Google Earth screenshots are north-up. Two pins give scale and rotation (about 1° to the UTM grid).

## 1. A land patch (fields, trees, houses, ponds, local roads): `tools/make_bogura_land.py`

1. Take a screenshot (Google Earth Pro or Esri), as large as possible (8000 px wide works well).
2. Put 2 pins far apart (opposite corners), with their UTM 45N coordinates written beside them (Google Earth: Tools > Options > UTM).
3. Draw the roads you want as paths in Google Earth Pro and save them as a KMZ.
   The name of each path sets the road type (any order, missing words = the patch default):
   - surface: `bfs` (brick flat soling), `hbb` (herringbone brick), `asphalt`, `rcc` (concrete), `earth` (kacha)
   - width: `12ft` or `3.6m`
   - class: `highway`, `primary`, `secondary`, `tertiary`, `village` (sets the embankment height and the AI speed)
   - example names: `bfs 12ft`, `asphalt 24ft primary`, `rcc 10ft`, `earth 8ft village`
   A KML road REPLACES the old OSM road it is drawn over (the old one is cut out where they run together for 25 m or more).
4. Add the patch to `PATCHES` in the tool:
   - `pins`: `[((px_x, px_y), (E, N)), ((px_x, px_y), (E, N))]` (pixel position of each pin centre in the screenshot)
   - `labels`: boxes (1 m raster px) over map labels / text, filled from the neighbours
   - `ponds`: one seed point (1 m raster px) inside each pond
   - `skip`: polygons (1 m raster px) left to the terrain (a river ...)
   - `roads`: the default road spec for the KML lines
   Run it once with `LAND_DEBUG=/some/folder` to see `<id>_land.png` (classes + houses) and fix the boxes / seeds.
5. Run:
   ```
   pip install numpy scipy pillow pyproj shapely
   python3 tools/make_bogura_land.py R02 /path/to/screenshot.jpg /path/to/R02.kmz
   ```
   It writes `tools/land/R02.json` and regenerates `src/bogura/land/LandData.ts` with ALL patches.

Classes: 1 tree (bari / bagan), 2 green field, 3 yellow (mustard) field, 4 pond, 5 built (bari, bazar), 6 bare / yard.
Houses: tin shed, red tin, pucca 1 floor, pucca 2 floors, from the roof colour and size.

## 2. A real junction / area (plaza, islands, kerbs): `tools/make_bogura_areas.py`

Same 2 pins. Trace the islands in image pixels, set the centre and radius, run the tool: it writes `src/bogura/areas/AreaData.ts`.

## 3. Raised roads: `src/bogura/RoadLift.ts`

Heights above the fields: highway 3-7 m, primary 2-4, secondary 1-3, tertiary 1-2, village roads ~0.5 m but 1-3 m on low land.
Change the table `RAISE` / `roadRaise()` there. Smaller roads climb to bigger ones on a 6 % ramp.

## Files of this kit

| File | What |
| --- | --- |
| `tools/make_bogura_land.py` | image + KMZ -> land patch |
| `tools/land/*.json` | the patches made so far (keep them: the TS file is built from all of them) |
| `tools/make_bogura_areas.py` | image -> junction area |
| `tools/IMAGE_UPDATE_GUIDE.md` | this guide |
| `src/bogura/land/LandData.ts` | GENERATED land data |
| `src/bogura/land/Land.ts` | land lookups (trees, grass, houses) |
| `src/bogura/land/LandLayer.ts` | draws fields, ponds, houses (+ colliders) |
| `src/bogura/areas/AreaData.ts` | GENERATED area data |
| `src/bogura/areas/BoguraAreas.ts`, `AreaLayer.ts` | area pad + drawing |
| `src/bogura/OsmRoads.ts` | road tiles + KML roads, duplicate cut, junction join |
| `src/bogura/OsmRoadLayer.ts` | road drawing (asphalt, brick, RCC, earth) |
| `src/bogura/RoadLift.ts` | raised roads |

## AI Studio areas (satellite + street view -> JSON)

See `HANDOFF_OURBOGURA_AISTUDIO.md` in the project root.
