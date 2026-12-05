#!/usr/bin/env python3
"""
Our Bogura: EXTRA LANDMARKS from the KMZ (2026-12-05)
  python3 tools/make_bogura_extras.py <ourbogura folder>     -> src/bogura/town/BoguraExtraData.ts   (numpy only; run make_bogura_chars.py first)
  1. houses on the GREEN chars (CHAR_HOUSES of BoguraCharData.ts): poor river-island houses (tin, semi-pucca, mud hut, bamboo hut)
  2. every polygon of the folder "Important Features": here "Bogura Markaj Mosjid" = the EVCity mosque model, centred in the polygon, long axis along the polygon.
     (the EVCity mosque is 48 x 52 m; a smaller polygon is only a warning, the model is NOT scaled)
Placements.ts adds BOGURA_EXTRA_LANDMARKS to BOGURA_LANDMARKS.
"""
import sys, os, re, glob, zipfile, json, math
import xml.etree.ElementTree as ET
import numpy as np
ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
SRC = os.path.join(ROOT, 'src'); IN_DIR = os.path.join(ROOT, 'tools/water')
OUT = os.path.join(SRC, 'bogura/town/BoguraExtraData.ts')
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

land = []
# 1. char houses
HOUSE_KINDS = [('house-tin', 11, 12, 0.35), ('house-semi-pucca', 11, 12, 0.30), ('mud-hut', 9, 7, 0.20), ('bamboo-hut', 8, 8, 0.15)]
cd = os.path.join(SRC, 'bogura/water/BoguraCharData.ts')
if os.path.exists(cd):
    H = json.loads(re.search(r'CHAR_HOUSES[^=]*= (\[.*?\]);\n', open(cd, encoding='utf-8').read(), re.S).group(1))
    for k, (x, z, yaw) in enumerate(H):
        r = ((k * 2654435761) % 1000) / 1000.0; acc = 0
        for id_, W, D, p in HOUSE_KINDS:
            acc += p
            if r < acc: break
        land.append(dict(id=id_, x=x, z=z, yaw=yaw, W=W, D=D, zone='bogura-char'))
    print('char houses', len(H))
# 2. important features
for f in sorted(glob.glob(os.path.join(IN_DIR, '*.kmz')) + glob.glob(os.path.join(IN_DIR, '*.kml'))):
    root = ET.fromstring(kml_text(f).encode('utf-8')); parent = {c: p for p in root.iter() for c in p}
    for pm in root.iter():
        if local(pm.tag) != 'Placemark': continue
        folders, p = [], parent.get(pm)
        while p is not None:
            if local(p.tag) == 'Folder': folders.append(([x.text for x in p if local(x.tag) == 'name'] or [''])[0].strip().lower())
            p = parent.get(p)
        if 'important features' not in folders: continue
        name = ([x.text for x in pm if local(x.tag) == 'name'] or [''])[0].strip()
        for c in pm.iter():
            if local(c.tag) == 'coordinates' and c.text:
                a = np.array([list(map(float, q.split(',')[:2])) for q in c.text.split() if ',' in q]); x, y = to_utm(a[:, 0], a[:, 1])
                P = np.stack([x - E0, N0 - y], 1); cen = P.mean(0); Q = P - cen
                w, v = np.linalg.eigh(np.cov(Q.T)); ax = v[:, 1]; nx = np.array([-ax[1], ax[0]])
                lng = np.ptp(Q @ ax); wid = np.ptp(Q @ nx)
                if re.search(r'mosjid|masjid|mosque|jame', name, re.I):
                    # model local +z = front, +x = width (yaw convention of the town data: front faces yaw); long axis -> depth
                    yaw = math.atan2(ax[0], ax[1])
                    W, D = 48, 52
                    land.append(dict(id='mosque', x=round(float(cen[0]), 1), z=round(float(cen[1]), 1), yaw=round(float(yaw), 3), W=W, D=D, zone='bogura-feature'))
                    print('feature %s: mosque at (%.0f, %.0f), polygon %.0f x %.0f m %s' % (name, cen[0], cen[1], wid, lng, '' if (wid >= W - 2 and lng >= D - 2) else '  ?? polygon is SMALLER than the 48 x 52 m model: it overhangs, check'))
                else:
                    print('feature %s: not a known kind (mosque only), skipped, polygon %.0f x %.0f m at (%.0f, %.0f)' % (name, wid, lng, cen[0], cen[1]))
                break
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w', encoding='utf-8', newline='\n') as fo:
    fo.write('// GENERATED by tools/make_bogura_extras.py (KMZ: houses on green chars, Important Features). Do not edit.\n')
    fo.write("import type { BuildingPlacement } from '../../buildings/Placements';\n")
    fo.write('export const BOGURA_EXTRA_LANDMARKS: readonly BuildingPlacement[] = %s;\n' % json.dumps(land))
print('extra landmarks', len(land), '->', OUT)
