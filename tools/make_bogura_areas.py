#!/usr/bin/env python3
"""
OUR BOGURA areas: real junctions traced by hand from a satellite screenshot (the screenshot itself stays OUTSIDE the game folder).

Each area: two pins (image px -> UTM45N) give a similarity transform; the islands are traced in image px; the paved surface is the union of
the buffered OSM roads (public/data/osm-roads) + the roundabout + a margin around each island, cut to the area circle.
Output: src/bogura/areas/AreaData.ts (game metres: x = E - 739786, z = 2750212 - N; (0, 0) = Satmatha).

  pip install shapely
  python3 tools/make_bogura_areas.py
"""
import glob, json, math, os
from shapely.geometry import LineString, Point, Polygon, mapping
from shapely.ops import unary_union

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
E0, N0 = 739786.0, 2750212.0  # Satmatha (Bogura town centre) = game (0, 0)


def similarity(p1, g1, p2, g2):
    """image px (u, v down) -> UTM (E, N) from two pins."""
    w1, w2 = complex(p1[0], -p1[1]), complex(p2[0], -p2[1])
    q1, q2 = complex(*g1), complex(*g2)
    a = (q2 - q1) / (w2 - w1)
    b = q1 - a * w1
    def f(u, v):
        q = a * complex(u, -v) + b
        return (q.real - E0, N0 - q.imag)
    return f, abs(a)


AREAS = [
    {
        'id': 'banani',
        'name': 'Banani Bypass Mor',
        # pin tips: (image px) -> (UTM45N E, N)
        'pins': [((5155.5, 579.5), (740624.66, 2746771.95)), ((652.5, 4608.75), (740243.48, 2746420.57))],
        'radius': 230.0,
        'centre_px': (3910, 2180),
        # central island (m): kerb ring, green ring, concrete ring, green centre; apron (flush, lighter concrete)
        'circle': {'kerb': 10.0, 'ring': 7.9, 'inner': 5.4, 'apron': 12.2},
        'islands': {
            'nw_crescent': [[3364, 1882], [3410, 1868], [3444, 1856], [3500, 1842], [3560, 1826], [3610, 1806], [3644, 1784], [3684, 1768], [3718, 1752], [3750, 1730], [3776, 1706], [3800, 1682], [3814, 1664], [3826, 1658], [3822, 1672], [3808, 1716], [3794, 1760], [3776, 1794], [3752, 1826], [3724, 1848], [3694, 1868], [3650, 1888], [3610, 1902], [3560, 1918], [3520, 1918], [3484, 1914], [3444, 1908], [3410, 1902], [3370, 1894]],
            'n_wedge': [[3934, 1480], [3948, 1550], [3960, 1590], [3968, 1684], [3980, 1810], [3994, 1940], [3880, 1918], [3876, 1902], [3902, 1834], [3926, 1726], [3936, 1630]],
            'w_triangle': [[3344, 2022], [3400, 2036], [3480, 2052], [3560, 2066], [3642, 2076], [3642, 2120], [3638, 2158], [3560, 2124], [3480, 2092], [3400, 2060], [3350, 2038]],
            'sw_median': [[3430, 2220], [3440, 2216], [3640, 2400], [3856, 2616], [3846, 2628], [3630, 2412]],
            's_wedge': [[3908, 2444], [3980, 2406], [4042, 2384], [4074, 2398], [4084, 2526], [4100, 2694], [4116, 2794], [4150, 2926], [4184, 3026], [4208, 3110], [4196, 3112], [4160, 3024], [4134, 2944], [4084, 2844], [4042, 2760], [4000, 2670], [3974, 2594], [3940, 2520]],
            'se_median': [[4204, 3104], [4214, 3102], [4346, 3398], [4336, 3402]],
        },
        # props (image px): the telecom tower NW of the mor, buses parked on the north side
        'tower_px': (3640, 1440),
        'buses_px': [((3370, 1652), (3490, 1648)), ((3510, 1646), (3630, 1640)), ((3650, 1638), (3760, 1626))],
    },
]

HALF_W = {0: 7.0, 1: 5.5, 2: 3.2, 3: 1.5}


def osm_lines():
    for f in glob.glob(os.path.join(ROOT, 'public/data/osm-roads/t_*.json')):
        for L in json.load(open(f))['lines']:
            p = L['p']
            x, z = p[0], p[1]
            pts = [(x, z)]
            for i in range(2, len(p), 2):
                x += p[i]; z += p[i + 1]
                pts.append((x, z))
            yield L, pts


def r2(v):
    return round(v, 2)


def ring(coords):
    c = list(coords)
    if c[0] == c[-1]:
        c = c[:-1]
    return [[r2(x), r2(z)] for x, z in c]


def build(A):
    f, scale = similarity(*A['pins'][0], *A['pins'][1])
    C = f(*A['centre_px'])
    R = A['radius']
    isl = {k: Polygon([f(u, v) for u, v in pts]).buffer(0) for k, pts in A['islands'].items()}
    parts = [Point(C).buffer(25, 48)]
    lines = []
    for L, pts in osm_lines():
        if not any(math.hypot(x - C[0], z - C[1]) < R + 60 for x, z in pts):
            continue
        ls = LineString(pts)
        parts.append(ls.buffer(HALF_W[L['c']], cap_style=2 if L['c'] < 2 else 1, join_style=1))
        if L['c'] == 0:
            lines.append(ls)
    for g in isl.values():
        parts.append(g.buffer(3.5))
    disc = Point(C).buffer(R, 128)
    pav = unary_union(parts).intersection(disc)
    pav = pav.buffer(1.5).buffer(-1.5).simplify(0.25)
    polys = list(pav.geoms) if pav.geom_type == 'MultiPolygon' else [pav]
    # small holes (slivers between carriageways) are paved over, real blocks inside a road loop stay open; the islands sit on top
    polys = [Polygon(p.exterior, [h for h in p.interiors if Polygon(h).area > 400]) for p in polys if p.area > 50]
    # lane lines: trunk carriageway centre lines outside the roundabout (dashed in the game)
    lanes = []
    for ls in lines:
        g = ls.intersection(disc).difference(Point(C).buffer(30))
        for s in (g.geoms if hasattr(g, 'geoms') else [g]):
            if s.length > 8:
                lanes.append([[r2(x), r2(z)] for x, z in s.coords])
    out = {
        'id': A['id'], 'name': A['name'], 'cx': r2(C[0]), 'cz': r2(C[1]), 'radius': R, 'circle': A['circle'],
        'paved': [ring(p.exterior.coords) for p in polys],
        'holes': [[ring(h.coords) for h in p.interiors] for p in polys],
        'islands': [{'id': k, 'p': ring(g.exterior.coords)} for k, g in isl.items()],
        'lanes': lanes,
        'tower': [r2(v) for v in f(*A['tower_px'])],
        'buses': [[[r2(v) for v in f(*a)], [r2(v) for v in f(*b)]] for a, b in A['buses_px']],
    }
    print(A['id'], 'centre', out['cx'], out['cz'], 'scale m/px', round(scale, 4), 'paved', len(polys), 'pts', sum(len(r) for r in out['paved']), 'lanes', len(lanes))
    return out


def main():
    areas = [build(A) for A in AREAS]
    dst = os.path.join(ROOT, 'src/bogura/areas/AreaData.ts')
    with open(dst, 'w') as fh:
        fh.write('/** OUR BOGURA real areas (junctions) traced from satellite images. GENERATED by tools/make_bogura_areas.py: do not edit by hand. Game metres. */\n')
        fh.write("export interface AreaIsland { id: string; p: [number, number][] }\n")
        fh.write("export interface AreaSpec { id: string; name: string; cx: number; cz: number; radius: number; circle: { kerb: number; ring: number; inner: number; apron: number }; paved: [number, number][][]; holes: [number, number][][][]; islands: AreaIsland[]; lanes: [number, number][][]; tower: [number, number]; buses: [[number, number], [number, number]][] }\n")
        fh.write('export const AREAS: AreaSpec[] = ' + json.dumps(areas, separators=(',', ':')) + ';\n')
    print('wrote', dst, os.path.getsize(dst), 'bytes')


if __name__ == '__main__':
    main()
