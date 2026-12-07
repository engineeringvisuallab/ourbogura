"""Our Bogura: HIGHWAYS FROM KMZ CENTRE LINES (Roktim 2026-12-06: "ami highway centerline dibo, tumi section onujai center er 2 pase 2 ta line
r 2 paser 2 ta service lane, alada shape"). Every tools/highway/*.kmz = one highway. ALL its LineStrings are joined (end to end, any order / direction, gaps up to JOIN_GAP m) into ONE centre line = one merged shape, never cut (Roktim 2026-12-06: "natore bogura 1ta, bogura noagaon 1ta merged shape, kata kata na").
Run tools/remove_bogura_highways.py first (once). Re-runnable: the highways made here are dropped and made again.
Section (Roktim's real N5 data, from the axis outwards): median 1 m (0.5 each side) | carriageway 10 m | gap 3 m | service lane 5 m (same level as the road).
  carriageway centre = 5.5 m from the axis, service lane centre = 16.0 m from the axis.
Makes, for each KMZ:
  - tiles public/data/osm-roads: two carriageway lines (c 0, dv 1, w 10, r 1) and two service lane lines (c 1, x 2, w 5, r 1); where an overpass of
    BoguraOverpassData lies on the highway the carriageway lines are split and the part on the bridge gets b = 1 (the service lanes stay on the ground)
  - src/bogura/roads/BoguraRoadData.ts: the divided highway (axis, cls hwy) + the two service lanes (cls sl)
Usage (project root): python3 tools/make_bogura_highway_kmz.py"""
import glob, json, math, os, re, zipfile
import xml.etree.ElementTree as ET
import numpy as np
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TILE = 5000.0
C_CARR, C_SL = 5.5, 16.0
W_CARR, W_SL = 10.0, 5.0
SEC_HWY = [10.5, 0.5, 3.65, 2.2, 2]; SEC_SL = [2.5, 0, 2.5, 0, 1]
SH_HWY, SH_SL = 3.0, 2.0
STEP = 20.0
# highway name / number by file name (extend here for the next highways)
JOIN_GAP = 400.0   # a KMZ drawn in pieces: the next piece may start up to this far (m) from the end of the chain
NAMES = {'dhaka_bogura_highway': ('Dhaka - Bogura Highway', 'N5'),
         'bogura_bypass': ('Bogura Bypass', 'N5-BP'),
         'bogura_rangpur_highway': ('Bogura - Rangpur Highway', 'N5-R'),
         'bogura_2nd_bypass': ('Bogura 2nd Bypass', 'BP2'),
         'natore_bogura_highway': ('Natore - Bogura Highway', 'N6'),
         'bogura_naogaon_highway': ('Bogura - Naogaon Highway', 'N507')}
# SINGLE carriageway highways (Roktim 2026-12-07: "2nd bypass ta 10 wide er road. tobe road er pore kisu jaiga o grass tarpore slope"):
# raised on its embankment everywhere, also inside the town area (tile nt = 1). ONE 10 m two-way carriageway on the axis, no median, no service lane | SH_SINGLE m paved edge (ribbon) | GRASS m flat grass verge on the embankment top | grass slope (RoadLift, 1:3 or flatter)
SINGLE = {'bogura_2nd_bypass'}
W_SINGLE, SH_SINGLE, GRASS = 10.0, 0.3, 3.0
SEC_SINGLE = [5.0, 0, 3.5, 1.5, 1]

t = open(ROOT + '/src/bogura/BoguraTerrainData.ts').read()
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

def kml_text(p):
    z = zipfile.ZipFile(p); n = [n for n in z.namelist() if n.lower().endswith('.kml')]
    return z.read('doc.kml' if 'doc.kml' in n else n[0]).decode('utf-8')

def kml_lines(p):
    """Every LineString of the KMZ as an array of (x, z) in the game grid (Polygons / Points are ignored)."""
    root = ET.fromstring(kml_text(p).encode('utf-8')); out = []
    for el in root.iter():
        if el.tag.split('}')[-1] != 'LineString': continue
        for c in el.iter():
            if c.tag.split('}')[-1] != 'coordinates': continue
            q = [list(map(float, s.split(',')[:2])) for s in (c.text or '').split() if s.count(',') >= 1]
            if len(q) >= 2:
                a = np.array(q); x, y = to_utm(a[:, 0], a[:, 1]); out.append(np.stack([x - E0, N0 - y], 1))
    return out

def merge_lines(L):
    """Join the pieces into ONE polyline: start with the longest, then repeatedly add the piece whose end / start is nearest to
    either end of the chain (flipped if needed), as long as the gap is <= JOIN_GAP. Returns (chain, [pieces left out])."""
    ln = lambda P: float(np.hypot(*np.diff(P, axis=0).T).sum())
    rest = sorted(L, key=ln, reverse=True); chain = rest.pop(0)
    while rest:
        best = None
        for k, Q in enumerate(rest):
            for end in (0, 1):                    # which end of the chain
                for fl in (0, 1):                 # Q as it is / flipped
                    c = chain[-1] if end else chain[0]
                    q0 = Q[::-1][0] if fl else Q[0]
                    d = float(np.hypot(*(c - q0)))
                    if best is None or d < best[0]: best = (d, k, end, fl)
        d, k, end, fl = best
        if d > JOIN_GAP: break
        Q = rest.pop(k)
        # Q starts at the chain end (fl = 0 -> Q as it is for the tail; for the head Q must END at the chain start)
        if end == 1: Q = Q[::-1] if fl else Q; chain = np.concatenate([chain, Q[1:] if d < 1 else Q])
        else:        Q = Q if fl else Q[::-1]; chain = np.concatenate([Q[:-1] if d < 1 else Q, chain])
    return chain, rest

def read_centre(p):
    L = kml_lines(p)
    chain, left = merge_lines(L)
    print('  KMZ', os.path.basename(p), len(L), 'line(s) ->', 1 if not left else '1 + %d NOT joined (gap > %d m)' % (len(left), JOIN_GAP))
    for Q in left: print('    left out: %d points, from (%d, %d) to (%d, %d)' % (len(Q), Q[0][0], Q[0][1], Q[-1][0], Q[-1][1]))
    return chain

def chaikin(P, it=2):
    for _ in range(it):
        Q = [P[0]]
        for a, b in zip(P[:-1], P[1:]): Q += [0.75 * a + 0.25 * b, 0.25 * a + 0.75 * b]
        Q.append(P[-1]); P = np.array(Q)
    return P

def resample(P, step):
    d = np.hypot(*np.diff(P, axis=0).T); s = np.concatenate([[0], np.cumsum(d)]); n = max(2, int(round(s[-1] / step)) + 1)
    u = np.linspace(0, s[-1], n)
    return np.stack([np.interp(u, s, P[:, 0]), np.interp(u, s, P[:, 1])], 1)

def offset(P, off):
    """P shifted by off m to the right of the travel direction (x east, z south): normal = (-tz, tx)."""
    T = np.zeros_like(P); T[1:-1] = P[2:] - P[:-2]; T[0] = P[1] - P[0]; T[-1] = P[-1] - P[-2]
    T /= np.hypot(*T.T)[:, None]; N = np.stack([-T[:, 1], T[:, 0]], 1)
    return P + N * off

def arc(P): return np.concatenate([[0], np.cumsum(np.hypot(*np.diff(P, axis=0).T))])

OV = []
fo = ROOT + '/src/bogura/roads/BoguraOverpassData.ts'
if os.path.exists(fo):
    OV = json.loads(re.search(r'= (\[\[.*\]\]);', open(fo).read()).group(1))

def bridge_spans(P):
    """[(s0, s1)] along the carriageway line P (arc length) where an overpass of BoguraOverpassData stands on it."""
    s = arc(P); out = []
    for cx, cz, dx, dz, h, *_ in OV:
        d = np.hypot(P[:, 0] - cx, P[:, 1] - cz); k = int(d.argmin())
        if d[k] > 40: continue
        tk = P[min(k + 1, len(P) - 1)] - P[max(k - 1, 0)]; tk /= np.hypot(*tk) or 1
        if abs(tk[0] * dx + tk[1] * dz) < 0.7: continue          # the overpass crosses it, it is not along it
        out.append((s[k] - h, s[k] + h))
    return out

def cut(P, s0, s1):
    s = arc(P); a = np.interp([max(s0, 0), min(s1, s[-1])], s, P[:, 0]), np.interp([max(s0, 0), min(s1, s[-1])], s, P[:, 1])
    mid = [i for i in range(len(P)) if s0 < s[i] < s1]
    return np.array([[a[0][0], a[1][0]]] + [P[i] for i in mid] + [[a[0][1], a[1][1]]])

def pieces(P, spans, maxlen=600.0):
    """Split P at the bridge spans and every maxlen m: [(points, is_bridge)]."""
    s = arc(P); cuts = sorted({0.0, s[-1]} | {min(max(v, 0), s[-1]) for sp in spans for v in sp})
    segs = []
    for a, b in zip(cuts[:-1], cuts[1:]):
        if b - a < 0.5: continue
        br = any(sp[0] - 0.01 <= a and b <= sp[1] + 0.01 for sp in spans)
        n = 1 if br else max(1, int(math.ceil((b - a) / maxlen)))
        for k in range(n): segs.append((a + (b - a) * k / n, a + (b - a) * (k + 1) / n, br))
    return [(cut(P, a, b), br) for a, b, br in segs]

def delta(P):
    R = [(round(float(x), 1), round(float(z), 1)) for x, z in P]
    flat = [R[0][0], R[0][1]]
    for a, b in zip(R, R[1:]): flat += [round(b[0] - a[0], 1), round(b[1] - a[1], 1)]
    return flat

# ---------------------------------------------------------------- tiles: drop the lines made by an earlier run (mark g = 1), add the new ones
tdir = ROOT + '/public/data/osm-roads'
index = json.load(open(tdir + '/index.json'))
tiles = {}
def tile_of(x, z): return (math.floor(x / TILE), math.floor(z / TILE))
def load(i, j):
    if (i, j) not in tiles:
        fn = f'{tdir}/t_{i}_{j}.json'
        tiles[(i, j)] = json.load(open(fn)) if os.path.exists(fn) else {'names': [], 'lines': []}
    return tiles[(i, j)]
for f in glob.glob(tdir + '/t_*.json'):
    d = json.load(open(f)); k = [L for L in d['lines'] if not L.get('g')]
    if len(k) != len(d['lines']): d['lines'] = k; i, j = map(int, os.path.basename(f)[2:-5].split('_')); tiles[(i, j)] = d
def name_idx(d, nm):
    if nm not in d['names']: d['names'].append(nm)
    return d['names'].index(nm)

# BoguraRoadData: drop an earlier run's roads (no starting with the highway number / SL-<number>-)
fnr = ROOT + '/src/bogura/roads/BoguraRoadData.ts'
src = open(fnr, encoding='utf-8').read()
m = re.search(r'(export const BOGURA_ROADS: BoguraRoad\[\] = JSON\.parse\()(".*?")(\);\n)', src, re.S)
roads = json.loads(json.loads(m.group(2)))
roads = [r for r in roads if not r.get('g')]

for kmz in sorted(glob.glob(ROOT + '/tools/highway/*.kmz')):
    key = os.path.splitext(os.path.basename(kmz))[0].lower()
    name, no = NAMES.get(key, (os.path.splitext(os.path.basename(kmz))[0].replace('_', ' '), 'HW-' + key[:6]))
    ax = resample(chaikin(read_centre(kmz)), STEP)
    print(name, no, 'axis', len(ax), 'points,', round(arc(ax)[-1]), 'm,', 'x', round(ax[:, 0].min()), '..', round(ax[:, 0].max()), 'z', round(ax[:, 1].min()), '..', round(ax[:, 1].max()))
    if key in SINGLE:
        # one two-way carriageway on the axis; the tile edge k = asphalt + paved edge + grass verge, so RoadLift keeps the embankment top flat over the grass
        nb = 0
        spans = bridge_spans(ax); nb += len(spans)
        for pts, br in pieces(ax, spans):
            i, j = tile_of(*pts[0]); d = load(i, j)
            L = {'c': 0, 'm': 0, 'r': 1, 'h': 1, 'w': W_SINGLE, 'k': W_SINGLE / 2 + SH_SINGLE + GRASS, 'a': W_SINGLE / 2, 'nt': 1, 'n': name_idx(d, name), 'g': 1}
            if br: L['b'] = 1
            L['p'] = delta(pts); d['lines'].append(L)
        roads.append({'no': no + '/1', 'name': name, 'cls': 'hwy', 'sec': SEC_SINGLE, 'sh': SH_SINGLE, 'p': [[round(float(v), 1) for v in ax.reshape(-1)]], 'g': 1})
        print('  single 10 m carriageway + %.1f m grass verge, overpasses on it:' % GRASS, nb)
        continue
    # the two carriageways run in opposite directions: the right one (+C) keeps the axis direction, the left one (-C) runs back
    sides = [(+1, 'R'), (-1, 'L')]
    nb = 0
    for sd, tag in sides:
        P = offset(ax, sd * C_CARR)
        spans = bridge_spans(P); nb += len(spans)
        for pts, br in pieces(P, spans):
            i, j = tile_of(*pts[0]); d = load(i, j)
            L = {'c': 0, 'm': 0, 'r': 1, 'h': 1, 'w': W_CARR, 'k': W_CARR / 2 + SH_HWY, 'a': W_CARR / 2, 'dv': 1, 'n': name_idx(d, name), 'g': 1}
            if br: L['b'] = 1
            L['p'] = delta(pts); d['lines'].append(L)
        S = offset(ax, sd * C_SL)
        for pts, _ in pieces(S, []):
            i, j = tile_of(*pts[0]); d = load(i, j)
            d['lines'].append({'c': 1, 'm': 0, 'r': 1, 'h': 8, 'w': W_SL, 'x': 2, 'k': W_SL / 2 + SH_SL, 'a': W_SL / 2, 'n': name_idx(d, 'Service Lane'), 'g': 1, 'p': delta(pts)})
        roads.append({'no': f'SL-{no}-{tag}', 'name': 'Service Lane', 'cls': 'sl', 'sec': SEC_SL, 'sh': SH_SL, 'p': [[round(float(v), 1) for v in S.reshape(-1)]], 'g': 1})
    roads.append({'no': no + '/1', 'name': name, 'cls': 'hwy', 'sec': SEC_HWY, 'sh': SH_HWY, 'p': [[round(float(v), 1) for v in ax.reshape(-1)]], 'g': 1})
    print('  overpasses on the carriageways:', nb)

body = '[\n' + ',\n'.join(json.dumps(o, separators=(',', ':'), ensure_ascii=False) for o in roads) + '\n]'
src = src[:m.start(2)] + json.dumps(body, ensure_ascii=False) + src[m.end(2):]
open(fnr, 'w', encoding='utf-8').write(src)
for (i, j), d in tiles.items(): json.dump(d, open(f'{tdir}/t_{i}_{j}.json', 'w'), separators=(',', ':'))
index['tiles'] = sorted(set(index['tiles']) | {f'{i}_{j}' for (i, j) in tiles}, key=lambda s: tuple(map(int, s.split('_'))))
json.dump(index, open(tdir + '/index.json', 'w'), separators=(',', ':'))
print('tiles written', len(tiles))
