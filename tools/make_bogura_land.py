#!/usr/bin/env python3
"""
OUR BOGURA real land (gram / bari / khet): land cover + houses + local roads read from a satellite screenshot.
The screenshot stays OUTSIDE the game folder: give its path on the command line. Only the numbers end up in the game.

Per patch (PATCHES below):
  - 2 pins (image px -> UTM45N E, N) give a similarity transform (rotation + scale + shift)
  - the photo is resampled to a north-up 0.5 m raster in game metres (x = E - 739786, z = 2750212 - N)
  - colours / texture -> classes: 1 tree (bagan, bari jungle), 2 green field, 3 mustard / yellow field, 4 pond, 5 built (bari, bazar), 6 bare / yard
  - bright roof blobs -> houses (centre, size, yaw, roof colour)
  - KML / KMZ lines (Google Earth) -> local roads (brick flat soling ...)
Output: src/bogura/land/LandData.ts

  pip install numpy scipy pillow pyproj
  python3 tools/make_bogura_land.py R01 /path/to/screenshot.jpg /path/to/R01.kmz
"""
import json, math, os, re, sys, zipfile
import numpy as np
from scipy import ndimage as nd
from PIL import Image, ImageDraw
import pyproj

Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
E0, N0 = 739786.0, 2750212.0
NONE, TREE, FG, FY, POND, BUILT, BARE = 0, 1, 2, 3, 4, 5, 6
CELL = 2.0  # land raster cell in the game (m)

PATCHES = {
    'R01': {
        'name': 'Chandaikona (Roktim bari road)',
        'pins': [((390, 320), (752613.93, 2718485.01)), ((5040, 4518), (753191.10, 2717985.19))],
        # map label boxes (1 m raster px, x0 y0 x1 y1): filled from the neighbours
        'labels': [(25, 22, 225, 48), (660, 0, 810, 22), (852, 20, 962, 42), (800, 180, 925, 203), (645, 212, 740, 236), (580, 246, 695, 268),
                   (0, 260, 55, 283), (138, 316, 198, 336), (430, 309, 545, 330), (245, 495, 335, 518), (580, 482, 765, 505), (600, 525, 800, 552),
                   (940, 260, 962, 284)],
        'ponds': [(700, 105), (705, 255), (108, 305)],      # seeds (1 m raster px)
        'skip': [[(888, 0), (962, 0), (962, 150), (940, 120), (915, 60)]],  # river: left to the terrain
        'roads': {'width': 3.66, 'surf': 'bfs', 'cls': 'village'},  # default for KML lines: 12 ft brick flat soling (BFS)
    },
    'R02': {
        'name': 'Bogura Airport, Erulia (Roktim, Google Earth)',
        'pins': [((5712, 618), (734574.19, 2752498.55)), ((537, 2977), (733178.13, 2751836.49))],  # pin tips (needle) in the screenshot
        'labels': [], 'autolabels': True, 'autoclasses': True, 'ponds': [], 'autoponds': True, 'skip': [],
        'skip_world': [[(-6342.9, -2463.4), (-4988.7, -1669.0), (-5143.6, -1405.0), (-6497.7, -2199.5)], [(-6131.3, -2310.3), (-5432.6, -1900.4), (-5710.5, -1426.9), (-6409.1, -1836.8)], [(-5958.8, -1606.2), (-5924.3, -1586.0), (-6096.4, -1292.7), (-6130.9, -1313.0)]],  # the Our Bogura place standing here (Config.bogura.evcPlace) keeps its own ground
        'roads': {'width': 3.66, 'surf': 'bfs', 'cls': 'village'},
    },
    'R03': {
        'name': 'Police Lines - Jaleshwaritola south (Roktim)',
        'pins': [((2799, 276), (740733.29, 2747922.47)), ((379, 2139), (739736.8, 2747131.0))],  # pin tips (needle) in the screenshot
        'labels': [], 'autolabels': True, 'autoclasses': True, 'ponds': [], 'autoponds': True, 'skip': [],
        'skip_world': [[(755.0, 2759.0), (845.0, 2759.0), (845.0, 2841.0), (755.0, 2841.0)]],  # the Our Bogura place standing here (Config.bogura.evcPlace) keeps its own ground
        'roads': {'width': 3.66, 'surf': 'bfs', 'cls': 'village'},
    },
    'R04': {
        'name': 'Majhira cantonment (Roktim)',
        'pins': [((5403, 323), (743754.43, 2742302.73)), ((554, 4624), (739402.26, 2738328.12))],  # pin tips (needle) in the screenshot
        'labels': [], 'autolabels': True, 'autoclasses': True, 'ponds': [], 'autoponds': True, 'skip': [],
        'skip_world': [[(1635.0, 9659.0), (1999.0, 9659.0), (1999.0, 9921.0), (1635.0, 9921.0)]],  # the Our Bogura place standing here (Config.bogura.evcPlace) keeps its own ground
        'roads': {'width': 3.66, 'surf': 'bfs', 'cls': 'village'},
    },
    'R05': {
        'name': 'Jahangirabad cantonment - Shakpala (Roktim)',
        'pins': [((2760, 432), (739736.8, 2747131.0)), ((388, 2132), (738266.37, 2746045.31))],  # pin tips (needle) in the screenshot
        'labels': [], 'autolabels': True, 'autoclasses': True, 'ponds': [], 'autoponds': True, 'skip': [],
        'skip_world': [],  # the Our Bogura place standing here (Config.bogura.evcPlace) keeps its own ground
        'roads': {'width': 3.66, 'surf': 'bfs', 'cls': 'village'},
    },
    'R06': {
        'name': 'Shaheed Ziaur Rahman Medical College (Roktim)',
        'pins': [((2781, 125), (738012.37, 2748272.17)), ((296, 2074), (737036.7, 2747473.29))],  # pin tips (needle) in the screenshot
        'labels': [], 'autolabels': True, 'autoclasses': True, 'ponds': [], 'autoponds': True, 'skip': [],
        'skip_world': [[(-1869.6, 2492.3), (-1940.3, 2421.6), (-1882.4, 2363.7), (-1811.7, 2434.4)]],  # the Our Bogura place standing here (Config.bogura.evcPlace) keeps its own ground
        'roads': {'width': 3.66, 'surf': 'bfs', 'cls': 'village'},
    },
    'R07': {
        'name': 'Sherpur town (Roktim)',
        'pins': [((2566, 206), (744889.15, 2730736.87)), ((392, 2056), (743879.99, 2729851.11))],  # pin tips (needle) in the screenshot
        'labels': [], 'autolabels': True, 'autoclasses': True, 'ponds': [], 'autoponds': True, 'skip': [],
        'skip_world': [],  # the Our Bogura place standing here (Config.bogura.evcPlace) keeps its own ground
        'roads': {'width': 3.66, 'surf': 'bfs', 'cls': 'village'},
    },
    'R08': {
        'name': 'Satmatha - Edward Park (Roktim)',
        'pins': [((5004, 361), (740277.61, 2750931.77)), ((605, 4506), (738631.06, 2749334.86))],  # pin tips (needle) in the screenshot
        'labels': [], 'autolabels': True, 'autoclasses': True, 'ponds': [], 'autoponds': True, 'skip': [],
        'skip_world': [[(-274.0, 113.0), (-190.0, 113.0), (-190.0, 213.0), (-274.0, 213.0)]],  # the Our Bogura place standing here (Config.bogura.evcPlace) keeps its own ground
        'roads': {'width': 3.66, 'surf': 'bfs', 'cls': 'village'},
    },
}

HW = [8, 7.5, 7, 6, 5.5, 4.5, 4, 3.5, 3, 4, 3, 1.6, 1.6, 1.6, 1.4, 2.5, 1.6, 4]
CW = [7, 6, 4, 1.6]


def osm_lines(x0, z0, x1, z1):
    out = []
    d0 = os.path.join(ROOT, 'public/data/osm-roads')
    for i in range(int(x0 // 5000) - 1, int(x1 // 5000) + 2):
        for j in range(int(z0 // 5000) - 1, int(z1 // 5000) + 2):
            f = os.path.join(d0, f't_{i}_{j}.json')
            if not os.path.exists(f):
                continue
            d = json.load(open(f))
            for L in d['lines']:
                p = L['p']; x, z = p[0], p[1]; pts = [(x, z)]
                for k in range(2, len(p), 2):
                    x += p[k]; z += p[k + 1]; pts.append((x, z))
                h = L.get('h', -1)
                out.append({'w': HW[h] if 0 <= h < len(HW) else CW[L['c']], 'pts': pts})
    return out


SURFS = {'bfs', 'hbb', 'asphalt', 'rcc', 'earth'}
CLASSES = {'highway': (0, 1), 'primary': (0, 2), 'secondary': (1, 3), 'tertiary': (1, 4), 'village': (2, -1)}


def road_spec(name, default):
    """Placemark name -> road spec. Words (any order): a surface (bfs, hbb, asphalt, rcc, earth), a width ('12ft' or '3.6m'),
    a class (highway, primary, secondary, tertiary, village). Missing words come from the patch default."""
    spec = dict(default)
    for w in (name or '').lower().replace(',', ' ').split():
        if w in SURFS:
            spec['surf'] = w
        elif w in CLASSES:
            spec['cls'] = w
        elif re.fullmatch(r'[0-9.]+ft', w):
            spec['width'] = round(float(w[:-2]) * 0.3048, 2)
        elif re.fullmatch(r'[0-9.]+m', w):
            spec['width'] = float(w[:-1])
    return spec


def kml_lines(path, default):
    """Every LineString of a KML / KMZ (Google Earth Pro): (points in game metres, road spec from its Placemark name)."""
    txt = zipfile.ZipFile(path).read('doc.kml').decode() if path.lower().endswith('.kmz') else open(path, encoding='utf8').read()
    t = pyproj.Transformer.from_crs(4326, 32645, always_xy=True)
    out = []
    for pm in re.findall(r'<Placemark>(.*?)</Placemark>', txt, re.S):
        nm = re.search(r'<name>(.*?)</name>', pm, re.S)
        spec = road_spec(nm.group(1) if nm else '', default)
        for c in re.findall(r'<coordinates>(.*?)</coordinates>', pm, re.S):
            P = []
            for q in c.split():
                lo, la = map(float, q.split(',')[:2])
                E, N = t.transform(lo, la)
                P.append((round(E - E0, 2), round(N0 - N, 2)))
            if len(P) >= 2:
                out.append((P, spec))
    return out


def stretch(r):
    s = np.empty_like(r)
    for c in range(3):
        lo, hi = np.percentile(r[..., c], [1, 99])
        s[..., c] = ((r[..., c] - lo) / (hi - lo)).clip(0, 1)
    return s


def majority(C, k, n=7):
    best = np.zeros(C.shape, np.float32); out = C.copy()
    for c in range(n):
        m = nd.uniform_filter((C == c).astype(np.float32), k)
        w = m > best; out[w] = c; best[w] = m[w]
    return out


def run(pid, img_path, kml_paths, debug_dir=None):
    P = PATCHES[pid]
    im = np.asarray(Image.open(img_path).convert('RGB')).astype(np.float32)
    H, W, _ = im.shape
    (pa, A), (pb, B) = P['pins']
    pa, pb = complex(pa[0], -pa[1]), complex(pb[0], -pb[1])
    ua, ub = complex(*A), complex(*B)
    s = (ub - ua) / (pb - pa)
    print(f'{pid}: {abs(s):.4f} m/px, rotation {math.degrees(math.atan2(s.imag, s.real)):.2f} deg')
    cs = [(lambda u: (u.real, u.imag))((complex(x, -y) - pa) * s + ua) for x, y in [(0, 0), (W, 0), (0, H), (W, H)]]
    e0 = math.ceil(max(cs[0][0], cs[2][0])); e1 = math.floor(min(cs[1][0], cs[3][0]))
    n1 = math.floor(min(cs[0][1], cs[1][1])); n0 = math.ceil(max(cs[2][1], cs[3][1]))
    # raster spans a whole number of land cells
    nx1 = int((e1 - e0) // CELL * CELL); ny1 = int((n1 - n0) // CELL * CELL)
    R = 0.5
    nx, ny = int(nx1 / R), int(ny1 / R)
    ee = e0 + (np.arange(nx) + 0.5) * R; nn = n1 - (np.arange(ny) + 0.5) * R
    EE, NN = np.meshgrid(ee, nn)
    q = (EE + 1j * NN - ua) / s + pa
    r = np.stack([nd.map_coordinates(im[..., c], [-q.imag, q.real], order=1) for c in range(3)], -1)
    X0, Z0 = e0 - E0, N0 - n1
    s2 = stretch(r)
    s1 = s2.reshape(ny // 2, 2, nx // 2, 2, 3).mean((1, 3))
    h, w = s1.shape[:2]
    f = nd.uniform_filter
    Rr, G, Bb = s1[..., 0], s1[..., 1], s1[..., 2]
    L = s1.mean(-1)
    sd3 = np.sqrt(np.maximum(f(L * L, 3) - f(L, 3) ** 2, 0))
    exg = 2 * G - Rr - Bb; yel = (Rr + G) / 2 - Bb
    gs, ys, Ls, sds = f(exg, 5), f(yel, 5), f(L, 5), f(sd3, 5)

    lab = np.zeros((h, w), bool)
    for a, b, c, d in P['labels']:
        lab[b:d, a:c] = True
    if P.get('autolabels'):
        # Google Earth text labels (pure white letters) and place icons (round coloured markers): found in the photo, filled from the neighbours
        mn = im.min(-1); mx = im.max(-1)
        k5 = max(3, int(round(1.2 / abs(s))) * 2 + 1)
        # letters: bright strokes right next to their black outline
        txt = (nd.maximum_filter(mn, k5) > 150) & (nd.minimum_filter(mx, k5) < 22) & (mn > 140)
        txt |= (mn > 228) | ((mx > 200) & (mx - mn > 120) & (im[..., 2] > 150) & (im[..., 0] < 120))  # white text, blue icons
        txt |= (im[..., 0] > 200) & (im[..., 1] > 150) & (im[..., 2] < 60)  # yellow pins
        txt |= (im[..., 0] > 210) & (im[..., 1] < 140) & (im[..., 2] < 90)  # orange / red icons
        txt = nd.binary_dilation(txt, iterations=max(2, int(round(2.5 / abs(s)))))
        tq = nd.map_coordinates(txt.astype(np.float32), [-q.imag, q.real], order=0) > 0.5
        tq = tq.reshape(ny // 2, 2, nx // 2, 2).any((1, 3))
        lab |= nd.binary_dilation(tq, iterations=2)
        # the legend / title boxes in the corners
        lab[:int(45 * abs(s)) + 5, :int(170 * abs(s)) + 5] = True
        lab[:int(90 * abs(s)) + 5, w - int(90 * abs(s)) - 5:] = True
    road_img = Image.new('L', (w, h), 0); dr = ImageDraw.Draw(road_img)
    local = []
    for kp in kml_paths:
        for pts, spec in kml_lines(kp, P['roads']):
            local.append((pts, spec))
            dr.line([(x - X0, z - Z0) for x, z in pts], fill=255, width=int(round(spec['width'] + 1.5)))
    # an OSM road drawn over by a local road is replaced by it (the game cuts it out too: OsmRoads.dropDuplicates)
    from shapely.geometry import LineString
    from shapely.ops import unary_union
    cover = unary_union([LineString(q).buffer(12) for q, _ in local]) if local else None
    for Ln in osm_lines(X0, Z0, X0 + w, Z0 + h):
        g = LineString(Ln['pts'])
        parts = [g] if cover is None or g.intersection(cover).length < 40 else [q for q in getattr(g.difference(cover), 'geoms', [g.difference(cover)]) if not q.is_empty]
        for q in parts:
            dr.line([(x - X0, z - Z0) for x, z in q.coords], fill=255, width=int(round(Ln['w'] + 2)))
    road = np.asarray(road_img) > 0
    skip_img = Image.new('L', (w, h), 0)
    for poly in P['skip']:
        ImageDraw.Draw(skip_img).polygon(poly, fill=255)
    for poly in P.get('skip_world', []):  # OUR BOGURA places (airport, army camp ...): polygons in game metres
        ImageDraw.Draw(skip_img).polygon([(x - X0, z - Z0) for x, z in poly], fill=255)
    skip = np.asarray(skip_img) > 0

    C = np.full((h, w), BARE, np.uint8)
    green = (gs > 0.15) & (sds < 0.07)
    C[green] = FG
    C[green & (ys > 0.17) & (Ls > 0.42)] = FY
    tree = (~green) & (Ls < 0.36) & (gs > -0.08) & (sds > 0.045)
    C[tree] = TREE
    built = (~green) & (~tree) & (sds > 0.06) & (Ls > 0.33)
    C[built] = BUILT
    if P.get('autoclasses'):
        # OUR BOGURA (Roktim's Google Earth town / cantonment shots: hazy, all kinds of light): the thresholds above are for the R01 photo.
        # Here each pixel is judged against its own 150 m neighbourhood: darker + greener than around = trees,
        # smooth + greener = crop field, brighter + rough = houses / bazar, the rest bare ground / roads.
        Lr = Ls - f(Ls, 151); gr = gs - f(gs, 151)
        BG = f(Bb - G, 5); pc = np.percentile
        tree = ((Lr < -0.03) & (gr > 0.0) & (sds > 0.018)) | ((Ls < pc(Ls, 25)) & (gs > pc(gs, 50)) & (sds > 0.015)) \
            | ((Ls < pc(Ls, 20)) & (sds > 0.012) & (BG < pc(BG, 85)))     # the darkest textured clumps: tree groves round the bari
        field = (sds < 0.03) & ((gr > 0.015) | (gs > pc(gs, 60))) & ~tree
        built = (Lr > 0.0) & (sds > 0.03) & ~tree & ~field
        C = np.full((h, w), BARE, np.uint8)
        C[built] = BUILT; C[field] = FG; C[tree] = TREE
        C[field & (ys > np.percentile(ys, 90))] = FY
        print(pid, 'classes', {k: round(float((C == k).mean()), 3) for k in range(7)})
    C = majority(majority(C, 5), 5)
    idx = nd.distance_transform_edt(lab, return_distances=False, return_indices=True)
    C = C[idx[0], idx[1]]
    if P.get('autoponds'):
        # ponds / river: dark, smooth, blue-green water, at least 150 m2
        water = (Ls < 0.30) & (sds < 0.035) & (Bb > Rr + 0.02)
        if P.get('autoclasses'):  # hazy shots: glass-smooth, bluer than the fields, not bright
            water = (sds < 0.008) & (BG > np.percentile(BG, 70)) & (Ls < np.percentile(Ls, 50))
        water = nd.binary_opening(water, iterations=2)
        lbw, nw = nd.label(water)
        szw = nd.sum(water, lbw, range(nw + 1))
        C[(szw[lbw] >= 150) & (lbw > 0)] = POND
    lb, _ = nd.label(C == FG)
    for x, y in P['ponds']:
        if lb[y, x]:
            C[lb == lb[y, x]] = POND
    for c in (FG, FY):
        lb, n = nd.label(C == c)
        sz = nd.sum(np.ones_like(lb), lb, range(n + 1))
        small = (sz[lb] < 60) & (lb > 0)
        C[small] = BARE
    core = nd.binary_opening(C == BUILT, iterations=3)
    lbB, _ = nd.label(C == BUILT)
    keep = np.unique(lbB[core])
    C[(C == BUILT) & ~np.isin(lbB, keep)] = BARE
    C = majority(C, 3)
    C[skip] = NONE

    # ---------- houses (0.5 m raster)
    L2 = s2.mean(-1); ex2 = 2 * s2[..., 1] - s2[..., 0] - s2[..., 2]
    bg = nd.median_filter(L2[::2, ::2], 31)
    bg = np.repeat(np.repeat(bg, 2, 0), 2, 1)[:L2.shape[0], :L2.shape[1]]
    up = lambda m: np.repeat(np.repeat(m, 2, 0), 2, 1)
    roof = (L2 - bg > 0.05) & (L2 > 0.34) & (ex2 < 0.06)
    roof &= ~up(nd.binary_dilation(road, iterations=1) | lab | skip | np.isin(C, [FG, FY, POND]))
    roof = nd.binary_fill_holes(nd.binary_closing(nd.binary_opening(roof, iterations=1), iterations=1))
    lb, _ = nd.label(roof)
    houses = []
    for i, sl in enumerate(nd.find_objects(lb)):
        m = lb[sl] == i + 1
        a = m.sum() * 0.25
        if a < 16 or a > 1200:
            continue
        yy, xx = np.nonzero(m); yy = yy + sl[0].start; xx = xx + sl[1].start
        px, pz = (xx + 0.5) * 0.5, (yy + 0.5) * 0.5
        cx, cz = px.mean(), pz.mean()
        ev, V = np.linalg.eigh(np.cov(np.vstack([px - cx, pz - cz])))
        ang = math.atan2(V[1, 1], V[0, 1])
        ca, sa = math.cos(ang), math.sin(ang)
        u = (px - cx) * ca + (pz - cz) * sa; t = -(px - cx) * sa + (pz - cz) * ca
        lu, hu = np.percentile(u, [2, 98]); lt, ht = np.percentile(t, [2, 98])
        Lw, Dw = hu - lu + 0.5, ht - lt + 0.5
        if a / (Lw * Dw) < 0.55 or min(Lw, Dw) < 3 or max(Lw, Dw) / min(Lw, Dw) > 4.5:
            continue
        mu, mt = (lu + hu) / 2, (lt + ht) / 2
        hx, hz = cx + mu * ca - mt * sa, cz + mu * sa + mt * ca
        # no house on a road: 25 points of the footprint (+ 0.5 m) against the road mask
        hit = False
        for fu in (-0.5, -0.25, 0, 0.25, 0.5):
            for ft in (-0.5, -0.25, 0, 0.25, 0.5):
                uu, tt = fu * (Lw + 1), ft * (Dw + 1)
                ix, iz = int(hx + uu * ca - tt * sa), int(hz + uu * sa + tt * ca)
                if 0 <= ix < w and 0 <= iz < h and road[iz, ix]:
                    hit = True
        if hit:
            continue
        col = s2[yy, xx].mean(0)
        bright = float(col.mean()); red = float(col[0] - col[2])
        # kind: 0 tin shed, 1 pucca 1 floor (flat concrete roof), 2 pucca 2 floors, 3 red / painted tin
        area = Lw * Dw
        kind = 3 if red > 0.1 else (2 if bright > 0.62 and area > 150 else 1 if bright > 0.58 else 0)
        houses.append((X0 + hx, Z0 + hz, float(Lw), float(Dw), ang, kind))
    # drop overlaps (keep the bigger)
    houses.sort(key=lambda q: -q[2] * q[3])
    kept = []
    for q in houses:
        if any(math.hypot(q[0] - k[0], q[1] - k[1]) < (min(q[2], q[3]) + min(k[2], k[3])) / 2 for k in kept):
            continue
        kept.append(q)
    print(f'{pid}: {len(kept)} houses, {len(local)} local road lines')

    # ---------- land raster (CELL m, mode of the 1 m classes)
    k = int(CELL)
    gh, gw = h // k, w // k
    blk = C[:gh * k, :gw * k].reshape(gh, k, gw, k).transpose(0, 2, 1, 3).reshape(gh, gw, k * k)
    cnt = np.stack([(blk == c).sum(-1) for c in range(7)], -1)
    G2 = cnt.argmax(-1).astype(np.uint8)
    flat = G2.ravel()
    rle = []
    i = 0
    while i < len(flat):
        j = i
        while j < len(flat) and flat[j] == flat[i]:
            j += 1
        rle.append(f'{chr(65 + int(flat[i]))}{j - i if j - i > 1 else ""}')
        i = j
    if debug_dir:
        pal = np.array([[0, 0, 0], [20, 80, 20], [120, 200, 60], [230, 220, 40], [40, 120, 230], [200, 170, 170], [150, 120, 85]], np.uint8)
        dbg = Image.fromarray(pal[C]); d = ImageDraw.Draw(dbg)
        for x, z, Lw, Dw, a, kd in kept:
            cx, cz = x - X0, z - Z0; c_, s_ = math.cos(a), math.sin(a)
            d.polygon([(cx + u * c_ - t * s_, cz + u * s_ + t * c_) for u, t in [(-Lw / 2, -Dw / 2), (Lw / 2, -Dw / 2), (Lw / 2, Dw / 2), (-Lw / 2, Dw / 2)]],
                      outline=(255, 0, 0) if kd == 0 else (255, 255, 255) if kd < 3 else (255, 0, 255))
        dbg.save(os.path.join(debug_dir, f'{pid}_land.png'))
    return {
        'id': pid, 'name': P['name'], 'x0': round(X0, 1), 'z0': round(Z0, 1), 'cell': CELL, 'nx': gw, 'nz': gh, 'rle': ''.join(rle),
        'houses': [round(v, 2) for q in kept for v in (q[0], q[1], q[2], q[3], q[4], q[5])],
        'roads': [{'w': sp['width'], 'surf': sp['surf'], 'cls': sp.get('cls', 'village'), 'p': [round(v, 2) for pt in pts for v in pt]} for pts, sp in local],
    }


def city_frontage(patches):
    """Roktim: in town nobody builds a tin shed on a main road. A photo house whose middle stands within 24 m of a highway /
    zila road / named city road (or 14 m of a town road) inside Bogura town or a Paurashava becomes pucca (2 floors if big enough)."""
    import re
    from shapely.geometry import LineString, Point
    from shapely.strtree import STRtree
    src = lambda q: open(os.path.join(ROOT, 'src', q), encoding='utf-8').read()
    s = src('bogura/roads/BoguraRoadData.ts')
    roads = json.loads(json.loads(re.search(r'BOGURA_ROADS: BoguraRoad\[\] = JSON\.parse\((".*?")\);', s, re.S).group(1)))
    a = src('bogura/BoguraAdminData.ts')
    unions = json.loads(re.search(r'UNION_REGIONS[^=]*= (\{.*?\});\n', a, re.S).group(1))
    from shapely.geometry import Polygon
    paura = []
    for name, parts in zip(unions['names'], unions['polys']):
        if not re.search(r'paurashava|pourashava', name, re.I): continue
        for rings in parts:
            ring = list(rings[0])
            for i in range(2, len(ring)): ring[i] += ring[i - 2]
            pts = [(ring[i], ring[i + 1]) for i in range(0, len(ring), 2)]
            if len(pts) >= 3: paura.append(Polygon(pts).buffer(0))
    def in_town(x, z):
        ex, ez = x / 3000, (z + 400) / 4800
        return ex * ex + ez * ez < 1 or any(pg.contains(Point(x, z)) for pg in paura)
    city = {'Sherpur Road', 'Rangpur Road', 'College Road', 'Shantahar Road'}
    geoms, reach = [], []
    for rd in roads:
        if rd['cls'] in ('sl', 'village'): continue
        main = rd['cls'] in ('hwy', 'zila') or rd.get('name') in city
        for p in rd['p']:
            if isinstance(p, str): p = json.loads(p)
            pts = [(p[i], p[i + 1]) for i in range(0, len(p), 2)]
            if len(pts) >= 2: geoms.append(LineString(pts)); reach.append(24.0 if main else 14.0)
    tree = STRtree(geoms)
    n = 0
    for P in patches:
        h = P['houses']
        for i in range(0, len(h), 6):
            x, z, Lw, Dw, kind = h[i], h[i + 1], h[i + 2], h[i + 3], h[i + 5]
            if kind in (1, 2): continue
            pt = Point(x, z)
            near = [j for j in tree.query(pt.buffer(24)) if geoms[j].distance(pt) <= reach[j]]
            if near and in_town(x, z):
                h[i + 5] = 2 if Lw * Dw >= 60 else 1; n += 1
    print('city frontage: %d tin houses made pucca' % n)


def main():
    pid, img = sys.argv[1], sys.argv[2]
    kmls = sys.argv[3:]
    dbg = os.environ.get('LAND_DEBUG')
    out_json = os.path.join(ROOT, 'tools', 'land', f'{pid}.json')
    os.makedirs(os.path.dirname(out_json), exist_ok=True)
    json.dump(run(pid, img, kmls, dbg), open(out_json, 'w'))
    # every patch made so far -> one TS file
    patches = [json.load(open(os.path.join(ROOT, 'tools', 'land', f))) for f in sorted(os.listdir(os.path.join(ROOT, 'tools', 'land'))) if f.endswith('.json')]
    city_frontage(patches)
    ts = ['// GENERATED by tools/make_bogura_land.py: real land patches (classes, houses, local roads) read from satellite screenshots. Do not edit.',
          '// classes: 0 none (terrain decides), 1 tree, 2 green field, 3 yellow / mustard field, 4 pond, 5 built (bari, bazar), 6 bare / yard',
          '// rle: one letter per run (A = class 0 ...), then the run length (missing = 1); rows north -> south (z grows), x east',
          '// houses: x, z, length, depth, yaw (rad, from +x towards +z), kind (0 tin shed, 1 pucca 1 floor, 2 pucca 2 floors, 3 red tin)',
          'export interface LandPatchData { id: string; name: string; x0: number; z0: number; cell: number; nx: number; nz: number; rle: string; houses: number[]; roads: { w: number; surf: string; cls?: string; p: number[] }[] }',
          f'export const LAND_PATCHES: LandPatchData[] = {json.dumps(patches, separators=(",", ":"))};', '']
    open(os.path.join(ROOT, 'src/bogura/land/LandData.ts'), 'w').write('\n'.join(ts))
    print('wrote src/bogura/land/LandData.ts', sum(len(p['rle']) for p in patches), 'rle chars')


if __name__ == '__main__':
    main()
