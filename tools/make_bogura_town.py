#!/usr/bin/env python3
"""
Our Bogura: TOWN BUILDINGS (2026-12-04, Roktim: "city te amon building o kisu add kro" + his Google Earth images of the dense town).
The EVCity buildings (shop houses, town houses, flats, banks, hotels ...) are put in ROWS along the real streets of Bogura town
(greater Bogura ellipse of BoguraAdmin.townAt) and of the other Paurashava towns, instead of standing at their old EVCity spots.

  python3 tools/make_bogura_town.py <ourbogura folder>          -> src/bogura/town/BoguraTownData.ts

Rules (change them here and run again):
  - main roads in town (highway / zila class, or the divided city roads Sherpur / Rangpur / College / Santahar Road): SHOP ROWS, shops shoulder
    to shoulder (1 - 2 m gap), a few banks / hotels / mixed-use blocks / offices near Satmatha; landmark EVCity buildings once each (mosque, cinema ...)
  - town streets: town houses, brick houses, flats, a corner shop now and then (3 - 7 m gaps)
  - village lanes inside greater Bogura: brick / semi-pucca houses, thinner
  - the other Paurashava towns: shop rows on their main roads, houses on their streets, thinner
Every building: front (model local +z) faces its road; it stands behind the asphalt + shoulder + footpath; it never touches another road,
the railway, a big river, Banani mor, the EVCity places (Config.bogura.evcPlace), an overpass, the start point or another building.
Deterministic (fixed seed per road piece).
"""
import json, math, os, re, sys, random, base64, zlib

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
SRC = os.path.join(ROOT, 'src')

def read(p):
    return open(os.path.join(SRC, p), encoding='utf-8').read()

# ---------------------------------------------------------------- data
s = read('bogura/roads/BoguraRoadData.ts')
ROADS = json.loads(json.loads(re.search(r'BOGURA_ROADS: BoguraRoad\[\] = JSON\.parse\((".*?")\);', s, re.S).group(1)))
r = read('bogura/BoguraRailData.ts')
RAIL = json.loads(re.search(r'RAIL_LINES[^=]*= (\[.*?\]);\n', r, re.S).group(1))
t = read('bogura/BoguraTerrainData.ts')
AUX = json.loads(re.sub(r'(\w+):', r'"\1":', re.search(r'AUX_GRID = (\{.*?\})', t).group(1)))
W = read('bogura/water/BoguraWaterData.ts')
WM = json.loads(re.search(r'WATER_META = (\{.*?\})', W).group(1))
WT = json.loads(re.search(r'WATER_TILES: readonly number\[\] = (\[.*?\]);', W).group(1))
WSDF = base64.b64decode(re.search(r'WATER_SDF_B64 = "([^"]*)"', W).group(1))
WIDX = {(WT[2 * k], WT[2 * k + 1]): k for k in range(len(WT) // 2)}
a = read('bogura/BoguraAdminData.ts')
UNIONS = json.loads(re.search(r'UNION_REGIONS[^=]*= (\{.*?\});\n', a, re.S).group(1))
AREAS = json.loads(re.search(r'AREAS: AreaSpec\[\] = (\[.*\]);', read('bogura/areas/AreaData.ts'), re.S).group(1))
OVER = json.loads(re.search(r'= (\[.*\]);', read('bogura/roads/BoguraOverpassData.ts')).group(1))
LANDS = [(float(m.group(1)), float(m.group(2)), float(m.group(3)), int(m.group(4)), int(m.group(5)))
         for m in re.finditer(r'"x0":([-\d.]+),"z0":([-\d.]+),"cell":([\d.]+),"nx":(\d+),"nz":(\d+)', read('bogura/land/LandData.ts'))]
cfg = read('core/Config.ts')
def place(name):
    m = re.search(name + r': \{ X: ([-\d.]+), Y: ([-\d.]+)', cfg)
    return (float(m.group(1)), -float(m.group(2))) if m else None

def river(x, z):
    """1 on water (river / pond from KMZ) and on its bank slope up to WATER_MARGIN m from the water edge (buildings stay clear), else 0"""
    n = int(WM['n']); tile = WM['tile']; cell = WM['cell']
    tx, tz = math.floor(x / tile), math.floor(z / tile)
    k = WIDX.get((tx, tz))
    if k is None: return 0.0
    i = min(n - 1, int((x - tx * tile) / cell)); j = min(n - 1, int((z - tz * tile) / cell))
    sd = int.from_bytes(WSDF[k * n * n + j * n + i:k * n * n + j * n + i + 1], 'little', signed=True) * WM['qs']
    return 1.0 if sd > -WATER_MARGIN else 0.0

WATER_MARGIN = 30.0   # m from the water edge (river bank 8-15 m high slopes ~ 24-45 m, pond bank 6-9 m)

# Paurashava polygons (delta coded like BoguraAdmin.Regions)
PAURA = []
for name, parts in zip(UNIONS['names'], UNIONS['polys']):
    if not re.search(r'paurashava|pourashava', name, re.I):
        continue
    for rings in parts:
        ring = list(rings[0])
        for i in range(2, len(ring)):
            ring[i] += ring[i - 2]
        pts = [(ring[i], ring[i + 1]) for i in range(0, len(ring), 2)]
        xs = [p[0] for p in pts]; zs = [p[1] for p in pts]
        PAURA.append((name, min(xs), max(xs), min(zs), max(zs), pts))

def in_ring(pts, x, z):
    ins = False; j = len(pts) - 1
    for i in range(len(pts)):
        xi, zi = pts[i]; xj, zj = pts[j]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi) + xi:
            ins = not ins
        j = i
    return ins

def bogura_town(x, z):
    ex, ez = x / 3000, (z + 400) / 4800
    return ex * ex + ez * ez < 1

def paura_at(x, z):
    for name, x0, x1, z0, z1, pts in PAURA:
        if x0 <= x <= x1 and z0 <= z <= z1 and in_ring(pts, x, z):
            return name
    return None

CITY_ROADS = {'Sherpur Road', 'Rangpur Road', 'College Road', 'Shantahar Road'}

# ---------------------------------------------------------------- obstacles
CELL = 40
segs = []      # (ax, az, bx, bz, clearance)
grid = {}
def add_seg(ax, az, bx, bz, clr):
    k = len(segs); segs.append((ax, az, bx, bz, clr))
    for cx in range(int(math.floor((min(ax, bx) - clr) / CELL)), int(math.floor((max(ax, bx) + clr) / CELL)) + 1):
        for cz in range(int(math.floor((min(az, bz) - clr) / CELL)), int(math.floor((max(az, bz) + clr) / CELL)) + 1):
            grid.setdefault((cx, cz), []).append(k)

SH = {'hwy': 1.5, 'sl': 0.6, 'zila': 1.0, 'town': 0.5, 'village': 0.4}
for rd in ROADS:
    hw = max(rd['sec'][0], *(rd.get('tp') or [0]))
    for p in rd['p']:
        for i in range(0, len(p) - 2, 2):
            add_seg(p[i], p[i + 1], p[i + 2], p[i + 3], hw + SH[rd['cls']] + 1.5)
for l in RAIL:
    p = l['p']
    for i in range(len(p) - 1):
        add_seg(p[i][0], p[i][1], p[i + 1][0], p[i + 1][1], 12.0)

# no-go discs / boxes (world x, z, radius)
DISCS = [(a['cx'], a['cz'], a['radius'] + 20) for a in AREAS]
DISCS += [(o[0], o[1], o[4] + 160) for o in OVER]
DISCS += [(-30, -10, 45), (-22, -26, 45)]  # start point + the parked fleet (Config.bogura.start / fleet)
for nm, rad in (('mall', 360), ('library', 70), ('thana', 70), ('army', 260), ('airportMil', 900)):
    p = place(nm)
    if p: DISCS.append((p[0], p[1], rad))
HOSPITAL = (-1876.0, 2428.0, 2.356, 80, 62)  # Shaheed Ziaur Rahman Medical College (Roktim's image): EVCity hospital, front to the highway (NE)
DISCS.append((HOSPITAL[0], HOSPITAL[1], 70))
ap = place('airport')
AIRPORT_BOX = None
if ap:
    b = float(re.search(r'airport: \{[^}]*bearingDeg: ([-\d.]+)', cfg).group(1))
    h = math.radians(90 - b)
    AIRPORT_BOX = (ap[0], ap[1], math.cos(h), math.sin(h))  # local x = dx c - dz s, z = dx s + dz c
def in_airport(x, z, m):
    if not AIRPORT_BOX: return False
    cx, cz, c, s_ = AIRPORT_BOX
    dx, dz = x - cx, z - cz
    lx, lz = dx * c - dz * s_, dx * s_ + dz * c
    return -760 - m <= lx <= 760 + m and -90 - m <= lz <= 434 + 330 + m  # pad + entrance road

def blocked_point(x, z):
    if river(x, z) > 0.05: return True
    for dx, dz, rr in DISCS:
        if (x - dx) ** 2 + (z - dz) ** 2 < rr * rr: return True
    for x0, z0, c, nx, nz in LANDS:
        if x0 - 20 <= x <= x0 + nx * c + 20 and z0 - 20 <= z <= z0 + nz * c + 20: return True
    return in_airport(x, z, 40)

def rect_seg_clear(cx, cz, ux, uz, hw, hd, seg):
    """True when the segment keeps its clearance from the rectangle (centre, along-axis u, half sizes)."""
    ax, az, bx, bz, clr = seg
    L = math.hypot(bx - ax, bz - az); n = max(1, int(L / 2.0))
    for k in range(n + 1):
        t = k / n; x = ax + (bx - ax) * t - cx; z = az + (bz - az) * t - cz
        lx = abs(x * ux + z * uz) - hw; lz = abs(-x * uz + z * ux) - hd
        if math.hypot(max(lx, 0), max(lz, 0)) < clr: return False
    return True

placed = []
pgrid = {}
def corners(cx, cz, ux, uz, hw, hd):
    vx, vz = -uz, ux
    return [(cx + ux * a * hw + vx * b * hd, cz + uz * a * hw + vz * b * hd) for a, b in ((1, 1), (1, -1), (-1, -1), (-1, 1))]
def overlap(A, B):
    for poly in (A, B):
        for i in range(4):
            x1, z1 = poly[i]; x2, z2 = poly[(i + 1) % 4]
            nx, nz = z2 - z1, x1 - x2
            pa = [nx * x + nz * z for x, z in A]; pb = [nx * x + nz * z for x, z in B]
            if max(pa) < min(pb) or max(pb) < min(pa): return False
    return True

def fits(cx, cz, ux, uz, W, D):
    hw, hd = W / 2, D / 2
    if blocked_point(cx, cz): return False
    C = corners(cx, cz, ux, uz, hw + 0.8, hd + 0.8)
    for x, z in C:
        if blocked_point(x, z): return False
    R = math.hypot(hw, hd) + 30
    seen = set()
    for gx in range(int(math.floor((cx - R) / CELL)), int(math.floor((cx + R) / CELL)) + 1):
        for gz in range(int(math.floor((cz - R) / CELL)), int(math.floor((cz + R) / CELL)) + 1):
            for k in grid.get((gx, gz), ()):
                if k in seen: continue
                seen.add(k)
                if not rect_seg_clear(cx, cz, ux, uz, hw, hd, segs[k]): return False
            for k in pgrid.get((gx, gz), ()):
                if k in seen: continue
                seen.add(k)
                if overlap(C, placed[k][1]): return False
    return True

def put(rec, cx, cz, ux, uz, W, D):
    k = len(placed); placed.append((rec, corners(cx, cz, ux, uz, W / 2 + 0.8, D / 2 + 0.8)))
    R = math.hypot(W, D) / 2
    for gx in range(int(math.floor((cx - R) / CELL)), int(math.floor((cx + R) / CELL)) + 1):
        for gz in range(int(math.floor((cz - R) / CELL)), int(math.floor((cz + R) / CELL)) + 1):
            pgrid.setdefault((gx, gz), []).append(k)

# ---------------------------------------------------------------- models (W along the road, D deep)
SIZE = {
    'shop-house-3': (13, 12), 'shop-house-4': (11, 11), 'shop-row': (26, 11), 'mixed-use-6': (19, 16), 'bank-compact': (16, 18),
    'hotel-boutique': (17, 18), 'apt-slim-9': (15, 14), 'apt-slim-14': (16, 15), 'office-slim-12': (21, 20), 'apartment-mid': (18, 13),
    'townhouse-3': (10, 12), 'house-brick-2': (13, 16), 'house-brick-3': (13, 16), 'house-semi-pucca': (11, 12), 'house-tin': (11, 12),
    'pharmacy': (9, 11), 'restaurant': (24, 26), 'clinic': (22, 25), 'diagnostic': (24, 18), 'row-house': (21, 10),
    'mosque': (48, 52), 'cinema': (27, 35), 'supermarket': (33, 36), 'hotel-3star': (39, 32), 'petrol-pump': (30, 24),
    'primary-school': (40, 36), 'high-school': (56, 60), 'college': (70, 46), 'bank': (26, 24), 'office-mid': (27, 26), 'mall': (61, 60),
}
MIX = {
    'core': [('shop-house-3', 30), ('shop-house-4', 22), ('shop-row', 10), ('mixed-use-6', 9), ('apt-slim-9', 6), ('bank-compact', 4),
             ('hotel-boutique', 2), ('office-slim-12', 3), ('pharmacy', 5), ('restaurant', 2), ('diagnostic', 2), ('clinic', 1), ('apartment-mid', 4)],
    'main': [('shop-house-3', 34), ('shop-house-4', 26), ('shop-row', 10), ('mixed-use-6', 4), ('pharmacy', 5), ('townhouse-3', 8), ('apt-slim-9', 4),
             ('bank-compact', 2), ('restaurant', 2), ('house-brick-2', 5)],
    'street': [('townhouse-3', 30), ('house-brick-2', 18), ('house-brick-3', 18), ('apt-slim-9', 4), ('apartment-mid', 8), ('shop-house-3', 8),
               ('shop-house-4', 6), ('row-house', 3), ('pharmacy', 2), ('house-semi-pucca', 3)],
    'lane': [('house-brick-2', 22), ('house-brick-3', 18), ('house-semi-pucca', 22), ('house-tin', 14), ('townhouse-3', 14), ('shop-house-4', 4)],
}
GAP = {'core': (0.8, 2.0), 'main': (1.0, 3.0), 'street': (3.0, 8.0), 'lane': (6.0, 22.0)}
FOOT = {'core': 3.0, 'main': 2.5, 'street': 1.5, 'lane': 2.5}
# EVCity landmark buildings, once each, on the first main-road frontage in town where they fit (nearest to Satmatha first)
LANDMARKS = ['mosque', 'cinema', 'supermarket', 'hotel-3star', 'bank', 'office-mid', 'college', 'high-school', 'primary-school', 'mall']

def pick(rng, mix):
    tot = sum(w for _, w in mix); v = rng.random() * tot
    for m, w in mix:
        v -= w
        if v <= 0: return m
    return mix[-1][0]

def kind_of(rd, x, z):
    town = bogura_town(x, z)
    paura = None if town else paura_at(x, z)
    if not town and not paura: return None
    cls = rd['cls']
    if cls == 'sl': return None
    main = cls in ('hwy', 'zila') or rd['name'] in CITY_ROADS
    if town:
        if main: return 'core' if math.hypot(x, z) < 1800 else 'main'
        return 'street' if cls == 'town' else 'lane'
    if main: return 'main'
    return 'street' if cls == 'town' else ('lane' if random.Random(int(x * 7 + z)).random() < 0.35 else None)

out = []
pieces = []
for ri, rd in enumerate(ROADS):
    for pi, p in enumerate(rd['p']):
        pts = [(p[i], p[i + 1]) for i in range(0, len(p), 2)]
        L = sum(math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) for i in range(len(pts) - 1))
        if L < 25: continue
        mx, mz = pts[len(pts) // 2]
        k = kind_of(rd, mx, mz)
        if not k: continue
        pieces.append((math.hypot(mx, mz), ['core', 'main', 'street', 'lane'].index(k), ri, pi, rd, pts, L, k))
pieces.sort(key=lambda q: (q[1], q[0]))  # main roads first (they take the frontage), near Satmatha first

landmarks = list(LANDMARKS)
for dist, _, ri, pi, rd, pts, L, kind in pieces:
    hw = max(rd['sec'][0], *(rd.get('tp') or [0])) + SH[rd['cls']]
    # arc-length table
    cum = [0.0]
    for i in range(len(pts) - 1): cum.append(cum[-1] + math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]))
    def at(sv):
        i = 0
        while i < len(cum) - 2 and cum[i + 1] < sv: i += 1
        seg = cum[i + 1] - cum[i] or 1
        t = (sv - cum[i]) / seg
        ax, az = pts[i]; bx, bz = pts[i + 1]
        return ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / seg, (bz - az) / seg
    for side in (1, -1):
        rng = random.Random(zlib.crc32(('%s|%d|%d' % (rd['no'], pi, side)).encode()))
        sv = 8.0
        while sv < L - 8:
            k2 = kind_of(rd, *at(min(sv, L))[:2])
            if not k2: sv += 20; continue
            mid = None
            if k2 in ('core', 'main') and landmarks and bogura_town(*at(sv)[:2]) and rng.random() < 0.06:
                mid = landmarks[0]
            if not mid: mid = pick(rng, MIX[k2])
            W, D = SIZE[mid]
            if sv + W > L - 8: break
            x, z, ux, uz = at(sv + W / 2)
            # chord direction over the footprint (curved roads)
            x0, z0, _, _ = at(sv); x1, z1, _, _ = at(sv + W)
            cl = math.hypot(x1 - x0, z1 - z0) or 1
            ux, uz = (x1 - x0) / cl, (z1 - z0) / cl
            nx, nz = -uz * side, ux * side
            ok = False
            for extra in (0, 4, 9, 15):
                off = hw + FOOT[k2] + 1.0 + extra + D / 2
                cx, cz = x + nx * off, z + nz * off
                if fits(cx, cz, ux, uz, W, D):
                    ok = True; break
            if ok:
                yaw = math.atan2(-nx, -nz)  # model front (local +z) towards the road
                rec = {'id': mid, 'x': round(cx, 1), 'z': round(cz, 1), 'yaw': round(yaw, 4), 'W': W, 'D': D, 'zone': 'bogura-' + k2, 'seed': rng.randrange(1, 999999)}
                put(rec, cx, cz, ux, uz, W, D)
                out.append(rec)
                if mid == (landmarks[0] if landmarks else None): landmarks.pop(0)
                g0, g1 = GAP[k2]
                sv += W + rng.uniform(g0, g1)
            else:
                sv += 3.0

# landmark list (PlacedBuildings: full model with its own collision)
hx, hz, hyaw, hW, hD = HOSPITAL
LAND = [{'id': 'hospital', 'x': hx, 'z': hz, 'yaw': hyaw, 'W': hW, 'D': hD, 'zone': 'bogura-szmc'}]

from collections import Counter
cnt = Counter(r['zone'] for r in out)
os.makedirs(os.path.join(SRC, 'bogura/town'), exist_ok=True)
with open(os.path.join(SRC, 'bogura/town/BoguraTownData.ts'), 'w', encoding='utf-8') as f:
    f.write('// GENERATED by tools/make_bogura_town.py (rows of EVCity buildings along the real Bogura streets). Do not edit by hand: change the rules in the tool and run it again.\n')
    f.write('// %d buildings: %s. Landmarks: EVCity hospital at Shaheed Ziaur Rahman Medical College. World metres (x east, z south), yaw: model front (local +z) faces the road.\n' % (len(out), ', '.join('%s %d' % kv for kv in sorted(cnt.items()))))
    f.write("import type { BuildingPlacement } from '../../buildings/Placements';\n")
    f.write('export const BOGURA_TOWN_BUILDINGS: readonly BuildingPlacement[] = JSON.parse(%s);\n' % json.dumps(json.dumps(out, separators=(',', ':'))))
    f.write('export const BOGURA_LANDMARKS: readonly BuildingPlacement[] = %s;\n' % json.dumps(LAND))
print(len(out), cnt, 'landmarks left', landmarks)
