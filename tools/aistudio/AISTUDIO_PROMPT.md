# TASK: Describe one real area of Bogura, Bangladesh, as JSON for a 3D game

You get:
1. `MAP.png`: top-down satellite image, north up, with 2 pins (P1, P2) and a scale bar.
2. `MAP_POINTS.png` (optional): same view, with numbered dots showing where each street photo was taken.
3. `SV01.jpg`, `SV02.jpg` ...: street view photos. SV01 belongs to dot 1, and so on.
4. The AREA INFO block typed by the user below the upload (area name, pin lat/lon, photo directions).

5. `MAP_REF.png` + `REFERENCE.txt` (optional): the same map with the roads already in the game (ids RD1, RD2 ...).

## Using the reference
- Use these roads to place things: say which side of which road a building is on.
- Do not trace these roads again. In "roads", list only roads visible in MAP.png that are NOT in the reference.
- If a reference road does not match the image, do not move it; report it in "unsure".

## Rules
- Report ONLY what is visible. Never invent. If unsure, write "unknown" and confidence "low".
- All positions use the MAP.png image: [x, y], each 0-1000, origin at the top-left (x to the right, y down).
- Give EVERY visible building, pond, field and tree group inside the image. Do not summarise, do not skip.
- Do not write code. Do not make pictures. Output ONE JSON only, no other text.
- If the JSON gets too long, stop after a complete item. When the user says "continue", send the rest as a second JSON with the same keys.

## Allowed values
- building type: tin_shed | red_tin | pucca_flat | shop_row | mosque | school | temple | market_shed | other
- roof colour / wall colour: hex, e.g. "#a84b3a"
- tree kind: broadleaf, coconut, datePalm, palmyra, banana, bamboo, koroi, bot, shimul, segun, sal, krishnachura, debdaru, gum, shrub
- field kind: green | mustard | bare_yard
- road surface: asphalt | brick_bfs | brick_hbb | rcc | earth
- shop kind: grocery | tea | cloth | sweets | veg | pharmacy | tailor | other

## Output format
{
  "area": "name",
  "pins": [{"id":"P1","xy":[0,0],"lat":0,"lon":0},{"id":"P2","xy":[0,0],"lat":0,"lon":0}],
  "buildings": [{"id":"B1","type":"pucca_flat","center":[0,0],"corners":[[0,0],[0,0],[0,0],[0,0]],
    "floors":1,"roofColor":"#888888","wallColor":"#cccccc","frontFaces":"N|E|S|W|unknown",
    "shops":[{"kind":"tea","signText":"exact text or unknown"}],
    "nearRoad":"RD1 or unknown","seenIn":["SV01"],"details":"veranda, boundary wall, gate, stairs ...","confidence":"high|medium|low"}],
  "roads": [{"surface":"earth","widthM":3,"points":[[0,0],[0,0]]}],
  "ponds": [{"outline":[[0,0]],"ghat":false}],
  "fields": [{"kind":"green","outline":[[0,0]]}],
  "trees": [{"kind":"coconut","xy":[0,0],"count":1}],
  "objects": [{"kind":"electric_pole|tube_well|haystack|bench|tea_stall|boundary_wall|culvert|other","points":[[0,0]],"note":""}],
  "unsure": ["things you could not decide"]
}
