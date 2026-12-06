#!/usr/bin/env python3
"""
Our Bogura: WATER BODIES (rivers, ponds) from KMZ / KML  (2026-12-05, Roktim: "pore aro river add korle only kmz/kml dilei hoy")

  1. put every water KMZ / KML into  tools/water/   (Google Earth polygons, any number of files, any number of polygons)
  2. python3 tools/make_bogura_water.py <ourbogura folder>        -> src/bogura/water/BoguraWaterData.ts
  3. npx tsc --noEmit, look in the game

Each polygon = the WATER AREA (the water edge). Placemark name decides the kind (change the rules in KINDS below):
  river : name has river / nodi / nod / khal / canal, or the area is over RIVER_AREA m2.
          Ground stands 4 - 8 m above the water (bank), the water is 5 - 10 m deep, the bank is steep: 3 - 5 m horizontal.
  pond  : everything else ("Untitled Polygon", "pukur", "pond" ...). Bank 2 - 3 m above the water, 2 - 4 m deep. Corners are rounded.
  A name can force the kind: start it with "river:" or "pond:" (e.g. "pond: Shimabari pukur"). Holes (inner rings) are islands.

How the game uses it (src/bogura/water/BoguraWater.ts, TerrainGenerator.sampleNatural):
  - SDF raster 4 m (signed distance to the water edge, + inside) in 256 m tiles, only tiles near water are stored
  - water level = the ground around the water (30 - 150 m ring, smoothed along the river, so the surface runs gently downhill) minus the bank height
  - bank height / depth vary slowly along a river (noise, 900 m), a pond has its own fixed numbers
  - flow direction of a river = along the channel, downhill
Deterministic. Needs: numpy scipy only (2026-12-05: no shapely / pyproj any more; the Jamuna is 25 x 51 km)
"""
import sys, os, re, glob, base64, zipfile, math, json
import xml.etree.ElementTree as ET
import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
SRC = os.path.join(ROOT, 'src')
OUT = os.path.join(SRC, 'bogura/water/BoguraWaterData.ts')
IN_DIR = os.path.join(ROOT, 'tools/water')

# ---------------------------------------------------------------- rules (Roktim's numbers)
RIVER_AREA = 150000.0           # m2: a bigger polygon is a river even without a name hint
KIND_RE = re.compile(r'river|nodi|\bnod\b|khal|canal|নদ|খাল', re.I)
RIVER = dict(bank=(4.0, 8.0), depth=(5.0, 10.0), wave=900.0, ring=(20.0, 150.0), sigma=350.0, speed=0.8)
POND = dict(bank=(2.0, 3.0), depth=(2.0, 4.0), wave=0.0, ring=(8.0, 70.0), sigma=120.0, speed=0.0)
POND_ROUND = 10.0               # m, rounds the corners of a pond polygon

CELL, N = 4.0, 64               # SDF cell (m), cells per tile side  -> tile 256 m
CC, CN = 16.0, 16               # coarse cell (m), coarse cells per tile side
TILE = CELL * N
QS = 0.5                        # SDF quantum (m): int8 -> +-63.5 m
REACH = 62.0                    # a tile is stored when some cell is within this distance of water

# ---------------------------------------------------------------- game grid (same as BoguraTerrainData)
t = open(os.path.join(SRC, 'bogura/BoguraTerrainData.ts'), encoding='utf-8').read()
O = re.search(r'BOGURA_ORIGIN_UTM45 = \{ e: (\d+), n: (\d+) \}', t)
E0, N0 = float(O.group(1)), float(O.group(2))
DG = json.loads(re.sub(r'(\w+):', r'"\1":', re.search(r'DEM_GRID = (\{.*?\})', t).group(1)))
DEM = np.frombuffer(base64.b64decode(re.search(r'DEM_B64 = "([^"]*)"', t).group(1)), np.uint8).reshape(DG['rows'], DG['cols']).astype(np.float64) * DG['step']
def utm45(lon, lat):
    """WGS84 -> UTM zone 45N (Krueger series, error < 1 mm here)"""
    a = 6378137.0; f = 1 / 298.257223563; k0 = 0.9996; e2 = f * (2 - f); ep2 = e2 / (1 - e2)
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
    class _T:
        @staticmethod
        def transform(lon, lat): return _tr.transform(lon, lat)
    to_utm = _T()
except Exception:
    class _T:
        @staticmethod
        def transform(lon, lat): return utm45(lon, lat)
    to_utm = _T()

def dem_at(x, z):
    u = (x - DG['x0']) / DG['cell'] - 0.5; v = (z - DG['z0']) / DG['cell'] - 0.5
    return map_coordinates(DEM, [v, u], order=3, mode='nearest')

# ---------------------------------------------------------------- read KMZ / KML
def kml_text(p):
    if p.lower().endswith('.kmz'):
        z = zipfile.ZipFile(p)
        n = [n for n in z.namelist() if n.lower().endswith('.kml')]
        return z.read('doc.kml' if 'doc.kml' in n else n[0]).decode('utf-8')
    return open(p, encoding='utf-8').read()

def ring(txt):
    pts = []
    for tok in txt.split():
        v = tok.split(',')
        if len(v) >= 2: pts.append((float(v[0]), float(v[1])))
    a = np.array(pts)
    x, y = to_utm.transform(a[:, 0], a[:, 1])
    return list(zip(x - E0, N0 - y))

def local(tag): return tag.split('}')[-1]

bodies = []
files = sorted(glob.glob(os.path.join(IN_DIR, '*.kmz')) + glob.glob(os.path.join(IN_DIR, '*.kml')))
if not files: sys.exit('no KMZ/KML in ' + IN_DIR)
for f in files:
    root = ET.fromstring(kml_text(f).encode('utf-8'))
    parent = {c: p_ for p_ in root.iter() for c in p_}
    SKIP_FOLDERS = ('river char', 'green sandy char', 'sandy char', 'highway overpass', 'bridge', 'embankment', 'important features', 'roads', 'railway')   # not water: other tools read them
    for pm in root.iter():
        if local(pm.tag) != 'Placemark': continue
        _fn, _p = [], parent.get(pm)
        while _p is not None:
            if local(_p.tag) == 'Folder': _fn.append(([x.text for x in _p if local(x.tag) == 'name'] or [''])[0].strip().lower())
            _p = parent.get(_p)
        if any(n_ in SKIP_FOLDERS for n_ in _fn): continue
        name = ''
        for e in pm:
            if local(e.tag) == 'name': name = (e.text or '').strip()
        for pg in pm.iter():
            if local(pg.tag) != 'Polygon': continue
            outer, holes = None, []
            for b in pg.iter():
                if local(b.tag) in ('outerBoundaryIs', 'innerBoundaryIs'):
                    for c in b.iter():
                        if local(c.tag) == 'coordinates' and c.text:
                            (holes if local(b.tag) == 'innerBoundaryIs' else [None])
                            r = ring(c.text)
                            if local(b.tag) == 'outerBoundaryIs': outer = r
                            else: holes.append(r)
            if outer is None or len(outer) < 4: continue
            nm = re.sub(r'^\s*(river|pond)\s*:\s*', '', name, flags=re.I)
            forced = re.match(r'^\s*(river|pond)\s*:', name, re.I)
            rings = [np.array(outer)] + [np.array(h) for h in holes if len(h) >= 4]
            def shoelace(r): return 0.5 * float(np.sum(r[:, 0] * np.roll(r[:, 1], -1) - np.roll(r[:, 0], -1) * r[:, 1]))
            area = abs(shoelace(rings[0])) - sum(abs(shoelace(h)) for h in rings[1:])
            if area <= 0: continue
            kind = forced.group(1).lower() if forced else ('river' if (KIND_RE.search(name) or area > RIVER_AREA) else 'pond')
            allp = rings[0]
            bodies.append(dict(name=nm or 'water', kind=kind, rings=rings, area=area, rnd=(POND_ROUND if kind == 'pond' else 0.0),
                               bounds=(float(allp[:, 0].min()), float(allp[:, 1].min()), float(allp[:, 0].max()), float(allp[:, 1].max())), file=os.path.basename(f)))
print('bodies', len(bodies), [(b['name'], b['kind'], round(b['area'])) for b in bodies])
if not bodies: sys.exit('no polygons')

# ---------------------------------------------------------------- global grids
minx = min(b['bounds'][0] for b in bodies) - 80; minz = min(b['bounds'][1] for b in bodies) - 80
maxx = max(b['bounds'][2] for b in bodies) + 80; maxz = max(b['bounds'][3] for b in bodies) + 80
TX0, TZ0 = int(math.floor(minx / TILE)), int(math.floor(minz / TILE))
TX1, TZ1 = int(math.floor(maxx / TILE)), int(math.floor(maxz / TILE))
NTX, NTZ = TX1 - TX0 + 1, TZ1 - TZ0 + 1
FX, FZ = NTX * N, NTZ * N      # fine grid cells
CX, CZ = NTX * CN, NTZ * CN    # coarse grid cells
gx0, gz0 = TX0 * TILE, TZ0 * TILE
print('grid tiles', NTX, 'x', NTZ, 'fine', FX, 'x', FZ)

SD = np.full((FZ, FX), -1000.0, np.float32)    # best signed distance
OWN = np.full((FZ, FX), -1, np.int16)           # which body

fxs = gx0 + (np.arange(FX) + 0.5) * CELL
fzs = gz0 + (np.arange(FZ) + 0.5) * CELL
# 2026-12-05: RASTER signed distance (even-odd scanline fill at the cell centres + scipy EDT, in blocks, in row bands). No shapely: a body as big as the
# Jamuna (25 x 51 km = 80 M fine cells) is done band by band. Accuracy: about half a cell at the water edge, exact distance beyond.
from scipy.ndimage import distance_transform_edt
BLK = 512; BAND = 1024

def fill_rings(rings, cell, ox, oz, i0, j0, i1, j1):
    """even-odd fill of the cells [i0,i1) x [j0,j1) (centre of cell i = ox + (i + 0.5) * cell)"""
    W, H = i1 - i0, j1 - j0
    JJ, XX = [], []
    for rc in rings:
        u = (rc[:, 0] - ox) / cell - 0.5 - i0; v = (rc[:, 1] - oz) / cell - 0.5 - j0
        for k in np.nonzero(v[:-1] != v[1:])[0]:
            ya, yb, xa, xb = v[k], v[k + 1], u[k], u[k + 1]
            lo, hi = (ya, yb) if ya < yb else (yb, ya)
            j = np.arange(max(0, int(math.ceil(lo))), min(H, int(math.ceil(hi))))
            if len(j): JJ.append(j); XX.append(xa + (j - ya) * (xb - xa) / (yb - ya))
    M = np.zeros((H, W), bool)
    if JJ:
        J = np.concatenate(JJ); X = np.concatenate(XX); o = np.lexsort((X, J)); J, X = J[o], X[o]
        if len(J) % 2: J, X = J[:-1], X[:-1]
        c1 = np.clip(np.ceil(X[0::2]), 0, W).astype(np.int64); c2 = np.clip(np.ceil(X[1::2]), 0, W).astype(np.int64); jr = J[0::2]
        D = np.zeros((H, W + 1), np.int16); np.add.at(D, (jr, c1), 1); np.add.at(D, (jr, c2), -1)
        M = np.cumsum(D, axis=1, dtype=np.int16)[:, :W] > 0
    return M

def raster_sd(rings, cell, ox, oz, i0, j0, i1, j1, lim, rnd=0.0):
    """signed distance (m, + inside) of the cells; -1000 farther than lim outside. rnd > 0: round the corners (opening by rnd metres, ponds)"""
    M = fill_rings(rings, cell, ox, oz, i0, j0, i1, j1)
    if rnd > 0 and M.any() and not M.all():
        r = rnd / cell
        M = distance_transform_edt(~(distance_transform_edt(M) > r)) <= r        # erode by r, dilate by r
    H, W = M.shape; out = np.full((H, W), -1000.0, np.float32)
    marg = int(math.ceil(lim / cell)) + 3
    for bj in range(0, H, BLK):
        for bi in range(0, W, BLK):
            ja, jb = max(0, bj - marg), min(H, bj + BLK + marg); ia, ib = max(0, bi - marg), min(W, bi + BLK + marg)
            m = M[ja:jb, ia:ib]
            if not m.any(): continue
            if m.all(): sd = np.full(m.shape, 1000.0, np.float32)
            else:
                din = distance_transform_edt(m); dout = distance_transform_edt(~m)
                sd = (np.where(m, din - 0.5, -(dout - 0.5)) * cell).astype(np.float32)
            sd[sd < -lim] = -1000.0
            out[bj:min(H, bj + BLK), bi:min(W, bi + BLK)] = sd[bj - ja:bj - ja + min(BLK, H - bj), bi - ia:bi - ia + min(BLK, W - bi)]
    return out

LIM = REACH + 4
MARG = int(math.ceil(LIM / CELL)) + 3
for bi, b in enumerate(bodies):
    x0, z0, x1, z1 = b['bounds']
    i0 = max(0, int((x0 - 70 - gx0) / CELL)); i1 = min(FX, int((x1 + 70 - gx0) / CELL) + 1)
    j0 = max(0, int((z0 - 70 - gz0) / CELL)); j1 = min(FZ, int((z1 + 70 - gz0) / CELL) + 1)
    for b0 in range(j0, j1, BAND):
        b1 = min(j1, b0 + BAND); w0 = max(j0, b0 - MARG); w1 = min(j1, b1 + MARG)
        sd = raster_sd(b['rings'], CELL, gx0, gz0, i0, w0, i1, w1, LIM, b['rnd'])[b0 - w0:b1 - w0]
        cur = SD[b0:b1, i0:i1]; better = sd > cur
        cur[better] = sd[better]; OWN[b0:b1, i0:i1][better] = bi
    print('  sdf', b['name'], (j1 - j0) * (i1 - i0), 'cells', flush=True)

# ---------------------------------------------------------------- coarse fields per body (level, bank, depth, flow)
def vnoise(lam, seed, X, Z):
    """smooth value noise 0..1, wavelength lam (m)"""
    rng = np.random.default_rng(seed)
    gw, gh = int((maxx - minx) / lam) + 6, int((maxz - minz) / lam) + 6
    R = rng.random((gh, gw))
    u = (X - minx) / lam + 2; v = (Z - minz) / lam + 2
    return map_coordinates(R, [v, u], order=3, mode='nearest').clip(0, 1)

cxs = gx0 + (np.arange(CX) + 0.5) * CC
czs = gz0 + (np.arange(CZ) + 0.5) * CC
LVL = np.zeros((CZ, CX), np.float32); BANK = np.zeros((CZ, CX), np.float32); DEP = np.zeros((CZ, CX), np.float32)
FLX = np.zeros((CZ, CX), np.float32); FLZ = np.zeros((CZ, CX), np.float32)
OWNC = np.full((CZ, CX), -1, np.int16)
# coarse owner = owner of the fine cell at the coarse centre
ratio = int(CC / CELL)
OWNC[:] = OWN[ratio // 2::ratio, ratio // 2::ratio][:CZ, :CX]
for bi, b in enumerate(bodies):
    K = RIVER if b['kind'] == 'river' else POND
    x0, z0, x1, z1 = b['bounds']
    r1 = K['ring'][1] + 4 * K['sigma'] / 3
    i0 = max(0, int((x0 - r1 - gx0) / CC)); i1 = min(CX, int((x1 + r1 - gx0) / CC) + 1)
    j0 = max(0, int((z0 - r1 - gz0) / CC)); j1 = min(CZ, int((z1 + r1 - gz0) / CC) + 1)
    X, Z = np.meshgrid(cxs[i0:i1], czs[j0:j1])
    lim_c = K['ring'][1] + 8
    if (j1 - j0) * (i1 - i0) * ratio * ratio <= 8_000_000:       # small body: fine raster, 2 x 2 cells around each coarse centre
        a_ = raster_sd(b['rings'], CELL, gx0, gz0, i0 * ratio, j0 * ratio, i1 * ratio, j1 * ratio, lim_c, b['rnd'])
        q = [a_[1::ratio, 1::ratio], a_[2::ratio, 1::ratio], a_[1::ratio, 2::ratio], a_[2::ratio, 2::ratio]]
        sdc = np.mean(q, axis=0); sdc[np.min(q, axis=0) <= -999] = -1000.0
    else:                                                        # the Jamuna: raster at the coarse cell
        sdc = raster_sd(b['rings'], CC, gx0, gz0, i0, j0, i1, j1, lim_c, b['rnd'])
    sdc = sdc.astype(np.float64)
    M = ((sdc <= -K['ring'][0]) & (sdc >= -K['ring'][1])).astype(float)
    if M.sum() < 3: M = (sdc <= -2).astype(float) * (sdc >= -K['ring'][1] - 40)
    g = dem_at(X, Z)
    s = K['sigma'] / CC
    num = gaussian_filter(g * M, s, mode='constant'); den = gaussian_filter(M, s, mode='constant')
    gs = np.where(den > 1e-3, num / np.maximum(den, 1e-9), g)
    if K['wave'] > 0:
        nb = vnoise(K['wave'], 11 + bi, X, Z); nd = vnoise(K['wave'] * 0.8, 71 + bi, X, Z)
    else:
        rr = np.random.default_rng(1000 + bi)
        nb = np.full(X.shape, rr.random()); nd = np.full(X.shape, rr.random())
    bank = K['bank'][0] + (K['bank'][1] - K['bank'][0]) * nb
    dep = K['depth'][0] + (K['depth'][1] - K['depth'][0]) * nd
    lvl = np.maximum(gs - bank, 1.5)
    # flow (river): along the channel, downhill. Channel direction from the structure tensor of the inside mask.
    fx = np.zeros(X.shape); fz = np.zeros(X.shape)
    if K['speed'] > 0:
        # window of this body, sampled at the coarse centres (big bodies like the Jamuna: no fine-grid filters). Sigmas are the same in metres (2 / 6 fine cells = 8 / 24 m)
        fi0, fi1 = int((i0 * CC) / CELL), int((i1 * CC) / CELL)
        fj0, fj1 = int((j0 * CC) / CELL), int((j1 * CC) / CELL)
        o_ = ratio // 2
        m = ((SD[fj0:fj1, fi0:fi1][o_::ratio, o_::ratio] > 0) & (OWN[fj0:fj1, fi0:fi1][o_::ratio, o_::ratio] == bi)).astype(float)[:X.shape[0], :X.shape[1]]
        if m.shape != X.shape: m = np.pad(m, ((0, X.shape[0] - m.shape[0]), (0, X.shape[1] - m.shape[1])))
        ms = gaussian_filter(m, 2.0 / ratio)
        gzz, gxx = np.gradient(ms)
        Jxx = gaussian_filter(gxx * gxx, 6.0 / ratio); Jzz = gaussian_filter(gzz * gzz, 6.0 / ratio); Jxz = gaussian_filter(gxx * gzz, 6.0 / ratio)
        th = 0.5 * np.arctan2(2 * Jxz, Jxx - Jzz) + math.pi / 2     # channel direction (perp. to the dominant gradient)
        tx_, tz_ = np.cos(th), np.sin(th)
        # downhill reference from the very smooth level
        lg = gaussian_filter(np.where(den > 1e-3, gs, 0.0), 40.0 / 1.0)
        dz, dx = np.gradient(lg)
        flip = (tx_ * (-dx) + tz_ * (-dz)) < 0
        tx_ = np.where(flip, -tx_, tx_); tz_ = np.where(flip, -tz_, tz_)
        fx, fz = tx_ * K['speed'], tz_ * K['speed']
    sel = (OWNC[j0:j1, i0:i1] == bi)
    for arr, v in ((LVL, lvl), (BANK, bank), (DEP, dep), (FLX, fx), (FLZ, fz)):
        a = arr[j0:j1, i0:i1]; a[sel] = v[sel]
    # cells where this body is not the owner but are inside the window still get a sensible value (used when bilinear-sampling next to a tile edge)
    free = (OWNC[j0:j1, i0:i1] < 0) & (LVL[j0:j1, i0:i1] == 0)
    for arr, v in ((LVL, lvl), (BANK, bank), (DEP, dep), (FLX, fx), (FLZ, fz)):
        a = arr[j0:j1, i0:i1]; a[free] = v[free]
    print('  field', b['name'], b['kind'], 'level', round(float(lvl[sel].min()), 1) if sel.any() else '-', '..', round(float(lvl[sel].max()), 1) if sel.any() else '-')

# fill coarse cells nobody owns with the nearest owned value (so bilinear at tile edges is smooth)
from scipy.ndimage import distance_transform_edt
for arr in (LVL, BANK, DEP, FLX, FLZ):
    valid = OWNC >= 0
    if valid.any() and not valid.all():
        idx = distance_transform_edt(~valid, return_distances=False, return_indices=True)
        arr[:] = arr[idx[0], idx[1]]

# ---------------------------------------------------------------- tiles
tiles = []
for tz in range(NTZ):
    for tx in range(NTX):
        blk = SD[tz * N:(tz + 1) * N, tx * N:(tx + 1) * N]
        if blk.max() > -REACH:
            tiles.append((tx, tz))
print('tiles stored', len(tiles))  # deep ones are counted below
sdf_b, lvl_b, bank_b, dep_b, flow_b = [], [], [], [], []
idx = []; deep = []
for kk, (tx, tz) in enumerate(tiles):
    idx += [TX0 + tx, TZ0 + tz]
    blk = SD[tz * N:(tz + 1) * N, tx * N:(tx + 1) * N]
    q = np.clip(np.round(blk / QS), -127, 127).astype(np.int8)
    if (q == 127).all(): deep.append(kk)            # far inside the water (>= 63.5 m from every edge): no SDF stored, the runtime knows it is 127
    else: sdf_b.append(q.tobytes())
    sl = (slice(tz * CN, (tz + 1) * CN), slice(tx * CN, (tx + 1) * CN))
    lvl_b.append(np.clip(np.round(LVL[sl] * 100), 0, 65535).astype('<u2').tobytes())
    bank_b.append(np.clip(np.round(BANK[sl] * 10), 0, 255).astype(np.uint8).tobytes())
    dep_b.append(np.clip(np.round(DEP[sl] * 10), 0, 255).astype(np.uint8).tobytes())
    fl = np.stack([FLX[sl], FLZ[sl]], axis=-1) * 50.0    # 0.02 m/s units
    flow_b.append(np.clip(np.round(fl), -127, 127).astype(np.int8).tobytes())
b64 = lambda parts: base64.b64encode(b''.join(parts)).decode()

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
    f.write('// GENERATED by tools/make_bogura_water.py from tools/water/*.kmz|kml. Do not edit. Run the tool again to add / change water.\n')
    f.write('// Bodies: ' + '; '.join(f"{b['name']} ({b['kind']}, {b['file']})" for b in bodies) + '\n')
    f.write('// Game grid: x = UTM45N easting - %d, z = %d - northing (same as BoguraTerrainData).\n' % (E0, N0))
    f.write('export const WATER_META = ' + json.dumps(dict(cell=CELL, n=N, ccell=CC, cn=CN, qs=QS, tile=TILE)) + ' as const;\n')
    f.write('/** tile indices (tx, tz) pairs, same order as the data below; tile origin = tx * 256, tz * 256 (m) */\n')
    f.write('export const WATER_TILES: readonly number[] = ' + json.dumps(idx) + ';\n')
    f.write('/** indices (into WATER_TILES) of the tiles deep inside big water (Jamuna): their SDF is all 127 and not stored below */\n')
    f.write('export const WATER_DEEP: readonly number[] = ' + json.dumps(deep) + ';\n')
    f.write('/** per NOT-deep tile 64 x 64 int8, signed distance to the water edge in 0.5 m (+ inside), cell centres */\n')
    f.write('export const WATER_SDF_B64 = "' + b64(sdf_b) + '";\n')
    f.write('/** per tile 16 x 16 uint16 LE, water surface height in cm */\n')
    f.write('export const WATER_LVL_B64 = "' + b64(lvl_b) + '";\n')
    f.write('/** per tile 16 x 16 uint8, bank height (ground above the water) in 0.1 m */\n')
    f.write('export const WATER_BANK_B64 = "' + b64(bank_b) + '";\n')
    f.write('/** per tile 16 x 16 uint8, water depth in 0.1 m */\n')
    f.write('export const WATER_DEPTH_B64 = "' + b64(dep_b) + '";\n')
    f.write('/** per tile 16 x 16 x (fx, fz) int8, flow in 0.02 m/s */\n')
    f.write('export const WATER_FLOW_B64 = "' + b64(flow_b) + '";\n')
print('deep tiles (no SDF)', len(deep), 'of', len(tiles))
print('written', OUT, os.path.getsize(OUT) // 1024, 'KB')
