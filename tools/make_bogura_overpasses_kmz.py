#!/usr/bin/env python3
"""
Our Bogura: OVERPASSES from the KMZ  (2026-12-05, Roktim: folder "Highway Overpass / Bridge")

  python3 tools/make_bogura_overpasses_kmz.py <ourbogura folder>     -> src/bogura/roads/BoguraOverpassData.ts   (needs numpy only)

Every polygon of  Highway Overpass / Bridge  = one overpass deck. Its long axis = the highway direction, its length = the bridge length.
Format of an entry (same as before): [x centre, z centre, dx, dz (unit, along the highway), half length m].
The old OSM-detected overpasses (make_bogura_overpasses.py) are KEPT (KEEP_OSM = True) unless a KMZ bridge lies within 350 m of them (the KMZ one replaces it).
Set KEEP_OSM = False to use only the KMZ. Prints for each bridge the nearest highway line (c = 0) and the angle to it: check the ones marked ??.
"""
import sys, os, re, glob, zipfile, json, math
import xml.etree.ElementTree as ET
import numpy as np

KEEP_OSM = True
ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
SRC = os.path.join(ROOT, 'src'); IN_DIR = os.path.join(ROOT, 'tools/water')
OUT = os.path.join(SRC, 'bogura/roads/BoguraOverpassData.ts')
t = open(os.path.join(SRC, 'bogura/BoguraTerrainData.ts'), encoding='utf-8').read()
O = re.search(r'BOGURA_ORIGIN_UTM45 = \{ e: (\d+), n: (\d+) \}', t); E0, N0 = float(O.group(1)), float(O.group(2))

def utm45(lon, lat):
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
    _tr = Transformer.from_crs(4326, 32645, always_xy=True); to_utm = lambda lo, la: _tr.transform(lo, la)
except Exception:
    to_utm = utm45
local = lambda tag: tag.split('}')[-1]
def kml_text(p):
    if p.lower().endswith('.kmz'):
        z = zipfile.ZipFile(p); n = [n for n in z.namelist() if n.lower().endswith('.kml')]
        return z.read('doc.kml' if 'doc.kml' in n else n[0]).decode('utf-8')
    return open(p, encoding='utf-8').read()

bridges = []
for f in sorted(glob.glob(os.path.join(IN_DIR, '*.kmz')) + glob.glob(os.path.join(IN_DIR, '*.kml'))):
    root = ET.fromstring(kml_text(f).encode('utf-8')); parent = {c: p for p in root.iter() for c in p}
    for pm in root.iter():
        if local(pm.tag) != 'Placemark': continue
        folders, p = [], parent.get(pm)
        while p is not None:
            if local(p.tag) == 'Folder': folders.append(([x.text for x in p if local(x.tag) == 'name'] or [''])[0].strip().lower())
            p = parent.get(p)
        if not ('bridge' in folders and any('overpass' in n for n in folders)): continue
        name = ([x.text for x in pm if local(x.tag) == 'name'] or [''])[0]
        for c in pm.iter():
            if local(c.tag) == 'coordinates' and c.text:
                a = np.array([list(map(float, q.split(',')[:2])) for q in c.text.split() if ',' in q])
                x, y = to_utm(a[:, 0], a[:, 1]); bridges.append((name.strip() or 'bridge', np.stack([x - E0, N0 - y], 1))); break
print('KMZ bridges', len(bridges))

# highway lines (c = 0) of the road tiles, to check the direction
def pts(L):
    p = L['p']; x, z = p[0], p[1]; P = [(x, z)]
    for i in range(2, len(p), 2): x += p[i]; z += p[i + 1]; P.append((x, z))
    return P
hwy = []
for f in glob.glob(os.path.join(ROOT, 'public/data/osm-roads/t_*.json')):
    for L in json.load(open(f))['lines']:
        if L['c'] == 0 and not L.get('sl'): hwy.append(pts(L))

def near_line(cx, cz):
    best = (1e9, None)
    for P in hwy:
        for a, b in zip(P, P[1:]):
            dx, dz = b[0] - a[0], b[1] - a[1]; l2 = dx * dx + dz * dz or 1e-9
            u = max(0, min(1, ((cx - a[0]) * dx + (cz - a[1]) * dz) / l2)); d = math.hypot(a[0] + dx * u - cx, a[1] + dz * u - cz)
            if d < best[0]: best = (d, (dx / math.sqrt(l2), dz / math.sqrt(l2)))
    return best

new = []
for name, P in bridges:
    c = P.mean(0); Q = P - c
    w, v = np.linalg.eigh(np.cov(Q.T)); ax = v[:, 1]                    # long axis
    d, hd = near_line(c[0], c[1])
    if hd is not None and abs(ax[0] * hd[0] + ax[1] * hd[1]) < 0.9 and d < 60: ax = np.array(hd) * (1 if ax @ np.array(hd) >= 0 else -1)   # the polygon is not along the road: take the road
    u = Q @ ax; lo, hi = u.min(), u.max(); cen = c + ax * (lo + hi) / 2; half = (hi - lo) / 2
    ang = math.degrees(math.acos(min(1, abs(ax[0] * hd[0] + ax[1] * hd[1])))) if hd else -1
    flag = '' if (d < 40 and ang < 25) else '  ?? (no highway line within 40 m / not along it: check)'
    print('  %-16s centre (%7.0f, %7.0f)  length %4.0f m  nearest highway %5.0f m, angle %4.0f deg%s' % (name[:16], cen[0], cen[1], 2 * half, d, ang, flag))
    new.append([round(float(cen[0]), 3), round(float(cen[1]), 3), round(float(ax[0]), 3), round(float(ax[1]), 3), round(float(half), 3)])

old = []
if KEEP_OSM and os.path.exists(OUT):
    s = open(OUT, encoding='utf-8').read()
    old = [o for o in json.loads(re.search(r'= (\[\[.*\]\]);', s, re.S).group(1)) if o[4] < 200]
    old = [o for o in old if all(math.hypot(o[0] - n[0], o[1] - n[1]) > 350 for n in new)]
    print('kept OSM overpasses', len(old), [(round(o[0]), round(o[1])) for o in old])
allo = old + new
with open(OUT, 'w', newline='\n') as fo:
    fo.write('// GENERATED by tools/make_bogura_overpasses_kmz.py (KMZ Highway Overpass / Bridge) + kept OSM ones (tools/make_bogura_overpasses.py): x, z centre, dx, dz direction, half length m\n')
    fo.write('export const BOGURA_OVERPASSES: readonly [number, number, number, number, number][] = ' + json.dumps(allo) + ';\n')
print('overpasses', len(allo), '->', OUT)
