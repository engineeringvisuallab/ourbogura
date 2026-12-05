#!/usr/bin/env python3
"""
Our Bogura: RIVER CHARS (sand bars / green islands inside the Jamuna) from the KMZ / KML  (2026-12-05, Roktim)

  python3 tools/make_bogura_chars.py <ourbogura folder>      -> src/bogura/water/BoguraCharData.ts
  (reads every KMZ / KML in tools/water/; needs only numpy scipy pillow; run AFTER / BEFORE make_bogura_water.py, order does not matter)

Folders in the KMZ:   River Char / "Green sandy Char"  -> kind green  (sand + grass + trees + a few houses)
                      River Char / "Sandy Char"        -> kind sand   (sand only, no tree, no house)
The polygon of a char is its OUTER EDGE (where the sand / green colour starts). Rules (Roktim's words):
  - char depth is 60 % LESS than the river:  at the polygon edge the water is only 0.4 x river depth deep
  - NOT all chars alike, and NO steep wall: every char has its own random slope. Outside the edge the bed falls slowly (about 70 - 180 m) to the river bed,
    inside it rises slowly to the shore line and then to the top. The shore line is warped by noise, so it never copies the polygon.
  - some sand chars are low (a shoal that stays under water, only a lighter patch), some are flat sand above water; green chars always stand 1.6 - 3 m above the water.
Code per 4 m cell (int8), independent of the river depth (the game multiplies by the local depth):
  -128 no char | -100 .. 0 : bed at (code/100) x depth below the water level (-100 = river bed, 0 = water level) | 1 .. 127 : land, code x 0.05 m above the water level
Houses of green chars are written as a list [x, z, yaw] (CHAR_HOUSES) for the building code.
Deterministic. Change numbers in CHAR below and run again.
"""
import sys, os, re, glob, base64, zipfile, math, json
import xml.etree.ElementTree as ET
import numpy as np
from scipy.ndimage import gaussian_filter, distance_transform_edt, map_coordinates
from PIL import Image, ImageDraw

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
SRC = os.path.join(ROOT, 'src')
OUT = os.path.join(SRC, 'bogura/water/BoguraCharData.ts')
IN_DIR = os.path.join(ROOT, 'tools/water')

D_REF = 7.5                    # m, middle of the river depth (5 - 10 m): only used to turn "slope" into metres
CHAR = dict(
    shallow=0.4,               # depth at the polygon edge = 40 % of the river depth (= 60 % less)
    out_run=(14.0, 40.0),      # outside run = depth(at edge, m) x this  -> about 40 - 120 m, random per char (x 1.5 below: see code)
    in_run=(18.0, 60.0),       # polygon edge -> shore line, run per metre of edge depth: 1:18 (steeper) .. 1:60 (very gentle)
    top_run=(50.0, 160.0),     # shore line -> top of the char, metres
    sand_top=(0.4, 1.4),       # m above water
    green_top=(1.6, 3.0),
    shoal_share=0.25,          # about this share of the SAND chars stays under water (a low shoal)
    warp=(12.0, 30.0), warp_wave=150.0,   # m: shore line noise amplitude and wavelength
)
CELL = 4.0; N = 64; TILE = CELL * N
HOUSE_CLUSTER_AREA = 250000.0   # m2 of green char per house cluster (1 - 3 clusters, 2 - 4 houses each)

# ---------------------------------------------------------------- game grid origin
t = open(os.path.join(SRC, 'bogura/BoguraTerrainData.ts'), encoding='utf-8').read()
O = re.search(r'BOGURA_ORIGIN_UTM45 = \{ e: (\d+), n: (\d+) \}', t)
E0, N0 = float(O.group(1)), float(O.group(2))

def utm45(lon, lat):
    """WGS84 -> UTM zone 45N (standard Krueger series, error < 1 mm here)"""
    a = 6378137.0; f = 1 / 298.257223563; k0 = 0.9996
    e2 = f * (2 - f); ep2 = e2 / (1 - e2)
    phi = np.radians(lat); lam = np.radians(lon - 87.0)
    Nn = a / np.sqrt(1 - e2 * np.sin(phi) ** 2); T = np.tan(phi) ** 2; C = ep2 * np.cos(phi) ** 2; A = lam * np.cos(phi)
    M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * np.sin(2 * phi)
             + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * np.sin(4 * phi) - (35 * e2 ** 3 / 3072) * np.sin(6 * phi))
    x = k0 * Nn * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000
    y = k0 * (M + Nn * np.tan(phi) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720))
    return x, y
try:
    from pyproj import Transformer
    _tr = Transformer.from_crs(4326, 32645, always_xy=True)
    to_utm = lambda lon, lat: _tr.transform(lon, lat)
except Exception:
    to_utm = utm45

def kml_text(p):
    if p.lower().endswith('.kmz'):
        z = zipfile.ZipFile(p)
        n = [n for n in z.namelist() if n.lower().endswith('.kml')]
        return z.read('doc.kml' if 'doc.kml' in n else n[0]).decode('utf-8')
    return open(p, encoding='utf-8').read()

def ring(txt):
    pts = [tuple(map(float, tok.split(',')[:2])) for tok in txt.split() if tok.count(',') >= 1]
    a = np.array(pts); x, y = to_utm(a[:, 0], a[:, 1])
    return np.stack([x - E0, N0 - y], axis=1)

def local(tag): return tag.split('}')[-1]

chars = []   # dict(kind, outer (n,2), holes)
for f in sorted(glob.glob(os.path.join(IN_DIR, '*.kmz')) + glob.glob(os.path.join(IN_DIR, '*.kml'))):
    root = ET.fromstring(kml_text(f).encode('utf-8'))
    parent = {c: p for p in root.iter() for c in p}
    for pm in root.iter():
        if local(pm.tag) != 'Placemark': continue
        names, p = [], parent.get(pm)
        while p is not None:
            if local(p.tag) == 'Folder':
                for e in p:
                    if local(e.tag) == 'name': names.append((e.text or '').strip().lower())
            p = parent.get(p)
        kind = None
        for nm in names:                      # nearest folder first
            if 'green' in nm: kind = 'green'; break
            if 'char' in nm and 'river' not in nm: kind = 'sand'; break
        if kind is None: continue
        for pg in pm.iter():
            if local(pg.tag) != 'Polygon': continue
            outer, holes = None, []
            for b in pg.iter():
                if local(b.tag) in ('outerBoundaryIs', 'innerBoundaryIs'):
                    for c in b.iter():
                        if local(c.tag) == 'coordinates' and c.text:
                            r = ring(c.text)
                            if local(b.tag) == 'outerBoundaryIs': outer = r
                            else: holes.append(r)
            if outer is not None and len(outer) >= 4: chars.append(dict(kind=kind, outer=outer, holes=holes, file=os.path.basename(f)))
print('chars', len(chars), 'green', sum(c['kind'] == 'green' for c in chars), 'sand', sum(c['kind'] == 'sand' for c in chars))
if not chars: sys.exit('no char polygons (folders named like "Green sandy Char" / "Sandy Char") in ' + IN_DIR)

# ---------------------------------------------------------------- global char grid (only the box round the chars)
RMAX = CHAR['shallow'] * D_REF * CHAR['out_run'][1] * 1.5 + 60
allp = np.concatenate([c['outer'] for c in chars])
minx, minz = allp.min(0) - RMAX; maxx, maxz = allp.max(0) + RMAX
TX0, TZ0 = int(math.floor(minx / TILE)), int(math.floor(minz / TILE))
NTX, NTZ = int(math.floor(maxx / TILE)) - TX0 + 1, int(math.floor(maxz / TILE)) - TZ0 + 1
FX, FZ = NTX * N, NTZ * N
gx0, gz0 = TX0 * TILE, TZ0 * TILE
print('char grid', FX, 'x', FZ, 'cells', round(FX * FZ * 2 / 1e6), 'MB')
CH = np.full((FZ, FX), -128, np.int8)
GR = np.zeros((FZ, FX), np.uint8)
smooth = lambda t: np.where(t <= 0, 0.0, np.where(t >= 1, 1.0, t * t * (3 - 2 * t)))
houses = []

for ci, c in enumerate(chars):
    rng = np.random.default_rng(5000 + ci * 7919 + int(abs(c['outer'][0][0])))
    g = c['kind'] == 'green'
    out_run = CHAR['shallow'] * D_REF * rng.uniform(*CHAR['out_run']) * 1.5      # m, edge -> river bed
    in_run = CHAR['shallow'] * D_REF * rng.uniform(*CHAR['in_run'])             # m, edge -> shore line
    top_run = rng.uniform(*CHAR['top_run'])
    warp_a = rng.uniform(*CHAR['warp'])
    shoal = (not g) and (ci % round(1 / CHAR['shoal_share'])) == 1      # every ~7th sand char stays under water (fixed, not random)
    top = (-rng.uniform(0.06, 0.16)) if shoal else rng.uniform(*(CHAR['green_top'] if g else CHAR['sand_top']))   # m above water (< 0: fraction of depth)
    x0, z0 = c['outer'].min(0) - out_run - 40; x1, z1 = c['outer'].max(0) + out_run + 40
    i0, j0 = int((x0 - gx0) / CELL), int((z0 - gz0) / CELL); i1, j1 = int((x1 - gx0) / CELL) + 1, int((z1 - gz0) / CELL) + 1
    i0, j0 = max(0, i0), max(0, j0); i1, j1 = min(FX, i1), min(FZ, j1)
    W, H = i1 - i0, j1 - j0
    im = Image.new('L', (W, H), 0); dr = ImageDraw.Draw(im)
    px = lambda a: [((x - gx0) / CELL - i0 - 0.5 + 0.5, (z - gz0) / CELL - j0 - 0.5 + 0.5) for x, z in a]
    dr.polygon(px(c['outer']), fill=1)
    for h in c['holes']: dr.polygon(px(h), fill=0)
    m = np.asarray(im, bool)
    if not m.any(): continue
    din = distance_transform_edt(m); dout = distance_transform_edt(~m)
    sd = np.where(m, din - 0.5, -(dout - 0.5)) * CELL                         # m, + inside
    wl = CHAR['warp_wave'] / CELL
    nz = gaussian_filter(rng.standard_normal((H, W)).astype(np.float32), wl / 2.0)
    nz /= max(1e-6, float(nz.std())); sdw = sd + nz * warp_a * 0.6
    inr = float(sdw.max())
    L0 = min(in_run, 0.55 * inr); Lt = min(top_run, max(8.0, 0.8 * (inr - L0)))
    # outside: from -shallow (at the edge) to -1 (river bed) over out_run, smoothstep
    fo = CHAR['shallow'] + (1 - CHAR['shallow']) * smooth(-sdw / out_run)
    code_out = -np.round(fo * 100)
    # inside: edge -> shore: fraction shallow -> 0 (half linear, half smooth: gentle, no wall)
    u = np.clip(sdw / max(L0, 1.0), 0, 1)
    fi = CHAR['shallow'] * (1 - (0.5 * u + 0.5 * smooth(u)))
    code_in_sub = -np.round(fi * 100)
    ut = np.clip((sdw - L0) / max(Lt, 1.0), 0, 1)
    if top >= 0:
        ripple = gaussian_filter(rng.standard_normal((H, W)).astype(np.float32), 3.0); ripple /= max(1e-6, float(ripple.std()))
        hl = top * smooth(ut) * (1 + 0.10 * ripple) + 0.05 * ripple * ut
        code_land = np.clip(np.round(hl / 0.05), 0, 127)
        code_in = np.where(sdw >= L0, code_land, code_in_sub)
    else:                                     # shoal: rises like the others but stops a little BELOW the water level, never dry
        code_in = np.minimum(code_in_sub, np.round(top * 100))
    code = np.where(sdw < 0, code_out, code_in).astype(np.int16)
    code = np.where((sdw < -out_run), -128, code)                              # beyond the run: no char (river bed)
    sub = CH[j0:j1, i0:i1]; better = code.astype(np.int8) > sub
    sub[better] = code.astype(np.int8)[better]
    if g:
        gs = GR[j0:j1, i0:i1]; gs[(code >= 4)] = 1
        # houses: a few small clusters on the highest dry part
        area = float(m.sum()) * CELL * CELL
        ncl = int(min(3, max(1, round(area / HOUSE_CLUSTER_AREA))))
        ok = (code >= 28) & (sdw > L0 + 25)
        ys, xs = np.nonzero(ok)
        if len(xs):
            for k in range(ncl):
                q = int(rng.integers(len(xs))); cx = gx0 + (i0 + xs[q] + 0.5) * CELL; cz = gz0 + (j0 + ys[q] + 0.5) * CELL
                for h in range(int(rng.integers(2, 5))):
                    a = rng.uniform(0, 2 * math.pi); d = rng.uniform(6, 26) if h else 0.0
                    hx, hz = cx + d * math.cos(a), cz + d * math.sin(a)
                    ii, jj = int((hx - gx0) / CELL) - i0, int((hz - gz0) / CELL) - j0
                    if 0 <= ii < W and 0 <= jj < H and code[jj, ii] >= 24:
                        houses.append([round(hx, 1), round(hz, 1), round(float(rng.uniform(0, 2 * math.pi)), 2)])
    print('  char %2d %-5s area %7.1f ha  out %3.0f m  shore %3.0f m  top %s  %s' % (ci, c['kind'], float(m.sum()) * CELL * CELL / 1e4, out_run, L0,
          ('shoal %.2f' % -top) if top < 0 else '%.1f m' % top, 'SHOAL' if shoal else ''))

# ---------------------------------------------------------------- tiles (only tiles that hold a char)
idx, ch_b, gr_b = [], [], []
for tz in range(NTZ):
    for tx in range(NTX):
        blk = CH[tz * N:(tz + 1) * N, tx * N:(tx + 1) * N]
        if (blk > -128).any():
            idx += [TX0 + tx, TZ0 + tz]; ch_b.append(blk.tobytes()); gr_b.append(GR[tz * N:(tz + 1) * N, tx * N:(tx + 1) * N].tobytes())
print('char tiles', len(idx) // 2, 'houses', len(houses))
b64 = lambda parts: base64.b64encode(b''.join(parts)).decode()
with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
    f.write('// GENERATED by tools/make_bogura_chars.py from tools/water/*.kmz|kml (River Char folders). Do not edit.\n')
    f.write('export const CHAR_META = ' + json.dumps(dict(cell=CELL, n=N, tile=TILE)) + ' as const;\n')
    f.write('/** tile indices (tx, tz) pairs, same order as the data below */\nexport const CHAR_TILES: readonly number[] = ' + json.dumps(idx) + ';\n')
    f.write('/** per tile 64 x 64 int8: -128 none | -100..0 bed at (code/100) x depth below the water | 1..127 land, 0.05 m above the water */\nexport const CHAR_B64 = "' + b64(ch_b) + '";\n')
    f.write('/** per tile 64 x 64 uint8: 1 = green char (grass, trees) */\nexport const CHAR_GREEN_B64 = "' + b64(gr_b) + '";\n')
    f.write('/** houses on green chars: x, z, yaw */\nexport const CHAR_HOUSES: readonly (readonly [number, number, number])[] = ' + json.dumps(houses) + ';\n')
print('written', OUT, os.path.getsize(OUT) // 1024, 'KB')
