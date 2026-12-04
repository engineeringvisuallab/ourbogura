# Our Bogura: the divided highways (2026-12-04, Roktim). Works on the OSM road tiles made by make_bogura_osm.py:
#  1. FIXED SECTION: the two carriageways of a divided road are re-drawn about their common centre line at a fixed distance (C m each side), so
#     the lanes never overlap and the section stays the same all along. Side roads that end on a carriageway move with it.
#  2. SERVICE LANES: a 5 m service lane (slow vehicles, rickshaw, CNG) outside each highway carriageway (SL m from it), not in towns and not on
#     the city divided roads; it starts / ends on the carriageway (a short merge) where the divided road starts / ends.
#  3. BAZAR OVERPASSES: at the important bazars the highway splits: both carriageways go up on a flyover in the middle (ramps, piers) and the
#     at-grade road moves SHIFT m out to both sides (wider in total), the cross roads meet it at grade under the flyover.
# New fields in the tile json: w = width override, x = 2 service lane, f = [start, full length] of a flyover piece.
# Usage: python3 make_bogura_highway.py <osm-roads in> <osm-roads out> <src/bogura/BoguraAdminData.ts>
# Re-runnable on its own output (the service lanes / flyovers are dropped and made again; the section is a fixed point).
import json, glob, os, math, re, sys, collections

IN, OUT, ADMIN = sys.argv[1], sys.argv[2], sys.argv[3]
# ROAD OVERPASSES (tools/make_bogura_overpasses.py, Roktim 2026-12-04): the highway goes over on the bridge, its service lanes go on at grade
# beside it (they are made along those bridges too)
_ovf = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(ADMIN))), 'bogura', 'roads', 'BoguraOverpassData.ts')
_ovf = _ovf if os.path.exists(_ovf) else os.path.join(os.path.dirname(os.path.abspath(ADMIN)), 'roads', 'BoguraOverpassData.ts')
OVERPASSES = json.loads(re.search(r'= (\[.*\]);', open(_ovf).read()).group(1)) if os.path.exists(_ovf) else []
def at_overpass(x, z):
    return any(abs((x - cx) * dx + (z - cz) * dz) < h + 6 and abs((x - cx) * dz - (z - cz) * dx) < 30 for cx, cz, dx, dz, h in OVERPASSES)
print('overpasses', len(OVERPASSES))
# REAL SECTION (Roktim 2026-12-04, Dhaka - Bogura - Rangpur highway): slope 5 m | service 5 m | 2.5-3 m (or none) | carriageway 10 m |
# median 1 m | carriageway 10 m | 2.5-3 m | service 5 m | slope 5 m (no slope at the bus stands). The city divided roads keep 7.3 + 2.2 + 7.3.
C = 5.5           # carriageway centre from the road axis (10 m carriageway, 1 m median)
C_CITY = 4.75     # city divided roads (7.3 m carriageway, 2.2 m median)
SL = 10.5         # service lane centre from its carriageway centre: the lane runs ~1 m lower on a berm of the highway embankment (Roktim:
                  # same height only at the bus stands / bazars), a kerb + guardrail on the top edge, a short slope down
SL_W, SL_W_BAZAR = 5.0, 5.0
FORK = 380.0      # flyover: at-grade road forks this far (m) from the bazar centre
SHIFT_FULL = 260.0  # ... and is fully SHIFT m out from here inwards (the ramps start here)
SHIFT = 9.0
CITY = {'Sherpur Road', 'Rangpur Road', 'College Road', 'Shantahar Road'}
# bazar centre = the junction of the main cross road with the highway
BAZARS = [('Mokamtala', -558, -14738), ('Mohasthan', -2255, -11729), ('Majhira', 2015, 7041), ('Sherpur', 5014, 20139), ('Chandaikona', 14593, 33906)]
TILE, CELL = 5000.0, 50.0

# ---------------------------------------------------------------- load
lines = []
for f in sorted(glob.glob(IN + '/t_*.json')):
    d = json.load(open(f))
    for l in d['lines']:
        if l.get('x') == 2 or 'f' in l: continue  # made by an earlier run
        q = l['p']; x, z = q[0], q[1]; pts = [[x, z]]
        for k in range(2, len(q), 2): x += q[k]; z += q[k + 1]; pts.append([x, z])
        lines.append({'c': l['c'], 'm': l.get('m', 0), 'b': l.get('b', 0), 'h': l.get('h'), 'name': d['names'][l['n']] if 'n' in l else None, 'pts': pts, 'w': l.get('w'), 'orig': [list(p) for p in pts], 'raw': l, 'tile': os.path.basename(f), 'x': l.get('x')})
index = json.load(open(IN + '/index.json'))
print('lines', len(lines))

# towns (Paurashava unions + greater Bogura), as BoguraAdmin.townAt
src = open(ADMIN).read()
U = json.loads(re.search(r'UNION_REGIONS[^=]*= (\{.*?\});\n', src).group(1))
towns = []
for nm, polys in zip(U['names'], U['polys']):
    if not re.search('paurashava|pourashava', nm, re.I): continue
    for poly in polys:
        for ring in poly[:1]:
            x, z = ring[0], ring[1]; r = [(x, z)]
            for k in range(2, len(ring), 2): x += ring[k]; z += ring[k + 1]; r.append((x, z))
            towns.append((min(p[0] for p in r), max(p[0] for p in r), min(p[1] for p in r), max(p[1] for p in r), r))
def in_ring(x, z, r):
    ins = False; j = len(r) - 1
    for i in range(len(r)):
        xi, zi = r[i]; xj, zj = r[j]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi) + xi: ins = not ins
        j = i
    return ins
def town_at(x, z):
    ex, ez = x / 3000, (z + 400) / 4800
    if ex * ex + ez * ez < 1: return True
    return any(a <= x <= b and c <= z <= d and in_ring(x, z, r) for a, b, c, d, r in towns)

def seglen(P): return sum(math.dist(a, b) for a, b in zip(P, P[1:]))
def densify(P, step):
    out = [P[0]]
    for a, b in zip(P, P[1:]):
        n = max(1, math.ceil(math.dist(a, b) / step))
        for s in range(1, n + 1): out.append([a[0] + (b[0] - a[0]) * s / n, a[1] + (b[1] - a[1]) * s / n])
    return out
def key(p): return (round(p[0] * 10), round(p[1] * 10))
def tang(P, k):
    a = P[max(k - 1, 0)]; b = P[min(k + 1, len(P) - 1)]
    dx, dz = b[0] - a[0], b[1] - a[1]; n = math.hypot(dx, dz) or 1
    return dx / n, dz / n

def build_grid(sel):
    g = collections.defaultdict(list)
    for i in sel:
        P = lines[i]['pts']
        for s in range(len(P) - 1):
            (ax, az), (bx, bz) = P[s], P[s + 1]
            for cx in range(math.floor(min(ax, bx) / CELL) - 1, math.floor(max(ax, bx) / CELL) + 2):
                for cz in range(math.floor(min(az, bz) / CELL) - 1, math.floor(max(az, bz) / CELL) + 2):
                    g[(cx, cz)].append((i, s))
    return g
def names_ok(a, b): return a == b or a is None or b is None or 'Bridge' in (a or '') or 'Bridge' in (b or '')
def partner(g, i, x, z, tx, tz, dmin, dmax):
    """The opposite-direction parallel carriageway beside (x, z): (gap, foot x, foot z, line) or None."""
    best = None; bd = dmax
    for (j, s) in g.get((math.floor(x / CELL), math.floor(z / CELL)), ()):
        if j == i or not names_ok(lines[i]['name'], lines[j]['name']): continue
        P = lines[j]['pts']; (ax, az), (bx, bz) = P[s], P[s + 1]
        dx, dz = bx - ax, bz - az; l2 = dx * dx + dz * dz
        if l2 < 1e-6: continue
        l = math.sqrt(l2)
        if (dx * tx + dz * tz) / l > -0.9: continue
        u = ((x - ax) * dx + (z - az) * dz) / l2
        if u < -0.02 or u > 1.02: continue
        u = min(max(u, 0), 1); px, pz = ax + dx * u, az + dz * u
        if abs((px - x) * tx + (pz - z) * tz) > 3: continue
        d = math.hypot(px - x, pz - z)
        if dmin <= d < bd: bd = d; best = (d, px, pz, j)
    return best

# ---------------------------------------------------------------- 1. fixed section
c0 = [i for i, l in enumerate(lines) if l['c'] == 0]
for i in c0: lines[i]['pts'] = densify(lines[i]['pts'], 25)
g = build_grid(c0)
moves = collections.defaultdict(list)
for i in c0:
    P = lines[i]['pts']; disp = []
    for k, (x, z) in enumerate(P):
        tx, tz = tang(P, k)
        b = partner(g, i, x, z, tx, tz, 3, 30)
        if not b: disp.append(None); continue
        d, px, pz, _ = b
        w = min(max((d - 3) / 4, 0), 1)
        mx, mz = (x + px) / 2, (z + pz) / 2; ux, uz = (x - px) / d, (z - pz) / d
        Cc = C_CITY if lines[i]['name'] in CITY else C
        disp.append((w * (mx + ux * Cc - x), w * (mz + uz * Cc - z)))
    # short holes (a vertex at a junction that saw no partner): interpolate
    k = 0
    while k < len(disp):
        if disp[k] is None:
            m = k
            while m < len(disp) and disp[m] is None: m += 1
            if k > 0 and m < len(disp) and m - k <= 3:
                a, b = disp[k - 1], disp[m]
                for q in range(k, m):
                    t = (q - k + 1) / (m - k + 1); disp[q] = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
            k = m
        else: k += 1
    for (x, z), dd in zip(P, disp):
        if dd and (abs(dd[0]) > 0.01 or abs(dd[1]) > 0.01): moves[key((x, z))].append((x + dd[0], z + dd[1]))
def apply_moves(moves):
    """Move every vertex within 0.6 m of a moved point by the same amount: the junction points of other lines follow (two lines that meet
    share a point only to a few cm: each line was rounded on its own)."""
    src = {}
    for k, v in moves.items():
        ox, oz = k[0] / 10, k[1] / 10
        src[k] = (ox, oz, sum(p[0] for p in v) / len(v) - ox, sum(p[1] for p in v) / len(v) - oz)
    G = collections.defaultdict(list)
    for e in src.values(): G[(math.floor(e[0]), math.floor(e[1]))].append(e)
    n = 0
    for l in lines:
        for p in l['pts']:
            e = src.get(key(p))
            if e is None:
                bd = 0.6
                cx, cz = math.floor(p[0]), math.floor(p[1])
                for a in (cx - 1, cx, cx + 1):
                    for b in (cz - 1, cz, cz + 1):
                        for f in G.get((a, b), ()):
                            d = math.hypot(f[0] - p[0], f[1] - p[1])
                            if d < bd: bd = d; e = f
            if e:
                p[0] += e[2]; p[1] += e[3]; n += 1
    return n
print('section: moved vertices', apply_moves(moves))

# ---------------------------------------------------------------- 3. bazar overpasses
c0 = [i for i, l in enumerate(lines) if l['c'] == 0]
g = build_grid(c0)
def smooth(e0, e1, x):
    t = min(max((x - e0) / (e1 - e0), 0), 1); return t * t * (3 - 2 * t)
flyovers = []
zones = []
for nm, bx, bz in BAZARS:
    # the nearest twinned carriageway segment: the axis direction
    best = None
    for i in c0:
        P = lines[i]['pts']
        for k in range(len(P) - 1):
            (ax, az), (cx, cz) = P[k], P[k + 1]
            dx, dz = cx - ax, cz - az; l2 = dx * dx + dz * dz
            if l2 < 1e-6: continue
            u = min(max(((bx - ax) * dx + (bz - az) * dz) / l2, 0), 1)
            d = math.hypot(ax + dx * u - bx, az + dz * u - bz)
            if d < 60 and (best is None or d < best[0]):
                t = (dx / math.sqrt(l2), dz / math.sqrt(l2))
                if partner(g, i, ax + dx * u, az + dz * u, t[0], t[1], 6, 30): best = (d, i, ax + dx * u, az + dz * u, t)
    if not best: print('bazar', nm, 'no divided highway'); continue
    _, i0, fx, fz, (tx, tz) = best
    # the road axis: the middle between the two carriageways, from every twinned vertex within 800 m (the highway may curve), ordered along
    # the highway direction at the bazar and averaged in 15 m bins
    mids = []
    for j in c0:
        if not names_ok(lines[j]['name'], lines[i0]['name']): continue
        P = lines[j]['pts']
        for k, (x, z) in enumerate(P):
            if math.hypot(x - bx, z - bz) > 800: continue
            t0, t1 = tang(P, k)
            if abs(t0 * tx + t1 * tz) < 0.5: continue
            pb = partner(g, j, x, z, t0, t1, 6, 30)
            if pb: mids.append(((x + pb[1]) / 2, (z + pb[2]) / 2))
    bins = collections.defaultdict(list)
    for (x, z) in mids: bins[math.floor(((x - bx) * tx + (z - bz) * tz) / 15)].append((x, z))
    AX = [(sum(p[0] for p in v) / len(v), sum(p[1] for p in v) / len(v)) for kk, v in sorted(bins.items())]
    cum = [0.0]
    for a, b in zip(AX, AX[1:]): cum.append(cum[-1] + math.dist(a, b))
    def proj(p):
        bd = 1e9; res = (0, 0)
        for k in range(len(AX) - 1):
            (ax, az), (cx, cz) = AX[k], AX[k + 1]
            dx, dz = cx - ax, cz - az; l2 = dx * dx + dz * dz
            if l2 < 1e-9: continue
            u = ((p[0] - ax) * dx + (p[1] - az) * dz) / l2
            uc = min(max(u, 0), 1)
            d = math.hypot(ax + dx * uc - p[0], az + dz * uc - p[1])
            if d < bd:
                l = math.sqrt(l2); bd = d; res = (cum[k] + u * l, ((p[0] - ax) * -dz + (p[1] - az) * dx) / l, -dz / l, dx / l)
        return res
    s0 = proj((bx, bz))[0]
    print('bazar', nm, 'axis', round(cum[-1]), 'm, bazar at', round(s0))
    S = lambda p: proj(p)[0] - s0
    Lat = lambda p: proj(p)[1]
    def nrm(p): r = proj(p); return r[2], r[3]
    Ax, Az = bx, bz
    hname = lines[i0]['name']
    # the carriageway pieces in the zone
    zl = [i for i in c0 if names_ok(lines[i]['name'], hname) and any(abs(S(p)) < FORK + 30 and 2 < abs(Lat(p)) < 12 for p in lines[i]['pts'])
          and abs(sum((b[0] - a[0]) * nrm(a)[1] - (b[1] - a[1]) * nrm(a)[0] for a, b in zip(lines[i]['pts'], lines[i]['pts'][1:]))) > 0.8 * seglen(lines[i]['pts'])]
    if any(lines[i]['b'] for i in zl): print('bazar', nm, 'bridge in the zone: skipped'); continue
    for i in zl:
        P = lines[i]['pts']; Q = [P[0]]
        for a, b in zip(P, P[1:]):
            sa, sb = S(a), S(b)
            for edge in (-FORK, 0.0, FORK):
                if (sa - edge) * (sb - edge) < 0:
                    t = (edge - sa) / (sb - sa); Q.append([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
            Q.append(b)
        # densify inside the zone
        R = [Q[0]]
        for a, b in zip(Q, Q[1:]):
            if abs(S(a)) <= FORK + 0.5 and abs(S(b)) <= FORK + 0.5: R += densify([a, b], 10)[1:]
            else: R.append(b)
        lines[i]['pts'] = R
    # the flyover lines: the carriageways before the shift, one per side, s from -FORK to +FORK
    for side in (1, -1):
        pts = sorted({(round(S(p), 2), p[0], p[1]) for i in zl for p in lines[i]['pts'] if abs(S(p)) <= FORK + 0.01 and Lat(p) * side > 0})
        pts = [[x, z] for s, x, z in pts]
        dd = [pts[0]]
        for p in pts[1:]:
            if math.dist(p, dd[-1]) > 2: dd.append(p)
        # direction of travel of this side
        i1 = next(i for i in zl if Lat(lines[i]['pts'][len(lines[i]['pts']) // 2]) * side > 0)
        P1 = lines[i1]['pts']
        if S(P1[-1]) < S(P1[0]): dd.reverse()
        full = seglen(dd)
        mid = min(range(len(dd)), key=lambda k: abs(S(dd[k])))
        flyovers.append({'name': nm + ' Flyover', 'pts': dd[:mid + 1], 'f': [0, round(full, 1)]})
        flyovers.append({'name': nm + ' Flyover', 'pts': dd[mid:], 'f': [round(seglen(dd[:mid + 1]), 1), round(full, 1)]})
        print('bazar', nm, 'side', side, 'flyover', round(full), 'm', len(dd), 'pts', 'axis', round(Ax), round(Az))
    # shift the at-grade carriageways out (the cross roads that end on them move along)
    mv = collections.defaultdict(list)
    for i in zl:
        for p in lines[i]['pts']:
            s, la = S(p), Lat(p)
            sh = SHIFT * smooth(FORK, SHIFT_FULL, abs(s))
            nx, nz = nrm(p)
            if sh > 0.01: mv[key(p)].append((p[0] + nx * sh * (1 if la > 0 else -1), p[1] + nz * sh * (1 if la > 0 else -1)))
    print('bazar', nm, 'at-grade moved', apply_moves(mv))
    zones.append((bx, bz))

# ---------------------------------------------------------------- 2. service lanes
c0 = [i for i, l in enumerate(lines) if l['c'] == 0]
g = build_grid(c0)
def near_bazar(x, z, r=FORK + 200): return any(math.hypot(x - a, z - b) < r for a, b in zones)
info = {}  # vertex key -> (twinned for a service lane, outward unit)
untw = collections.defaultdict(list)
for i in c0:
    l = lines[i]; P = l['pts']
    for k, (x, z) in enumerate(P):
        tx, tz = tang(P, k)
        b = partner(g, i, x, z, tx, tz, 3, 32)
        ok = (b is not None and b[0] >= 8.5 and (not l['b'] or at_overpass(x, z)) and l['name'] not in CITY and (not town_at(x, z) or near_bazar(x, z))
              and (lines[b[3]]['name'] not in CITY))
        if ok: info[(i, k)] = ((x - b[1]) / b[0], (z - b[2]) / b[0])
        else: untw[(math.floor(x / 60), math.floor(z / 60))].append((x, z))
def taper(x, z, tx, tz):
    """0 at the end of a divided stretch -> 1 from 55 m in."""
    dm = 1e9
    for cx in range(math.floor(x / 60) - 1, math.floor(x / 60) + 2):
        for cz in range(math.floor(z / 60) - 1, math.floor(z / 60) + 2):
            for (ux, uz) in untw.get((cx, cz), ()):
                ax = (ux - x) * tx + (uz - z) * tz
                if abs((ux - x) * -tz + (uz - z) * tx) < 4 and abs(ax) < dm: dm = abs(ax)
    return smooth(15, 55, dm)
# the OSM roads that already run beside a highway carriageway (old side lanes, village roads along the highway) become its service lane:
# they are moved to the service lane line (SL m out) and no new lane is made there, so nothing lies on top of anything
TG = collections.defaultdict(list)
for (i, k), o in info.items():
    P = lines[i]['pts']; t = tang(P, k)
    TG[(math.floor(P[k][0] / 30), math.floor(P[k][1] / 30))].append((P[k][0], P[k][1], o[0], o[1], t[0], t[1], i, k))
def twin_near(x, z, tx, tz):
    best = None; bd = 1e9
    for cx in range(math.floor(x / 30) - 1, math.floor(x / 30) + 2):
        for cz in range(math.floor(z / 30) - 1, math.floor(z / 30) + 2):
            for e in TG.get((cx, cz), ()):
                if abs(e[4] * tx + e[5] * tz) < 0.85: continue
                along = (x - e[0]) * e[4] + (z - e[1]) * e[5]
                lat = (x - e[0]) * e[2] + (z - e[1]) * e[3]
                if abs(along) > 14 or not (1.5 <= lat <= 20): continue
                d = math.hypot(x - e[0], z - e[1])
                if d < bd: bd = d; best = (e, lat)
    return best
side_mv = collections.defaultdict(list); occupied = set(); nside = 0
for li, l in enumerate(lines):
    if l['c'] == 0 or l['c'] > 2 or l['b']: continue
    P = l['pts']
    if not any(twin_near(x, z, *tang(P, k)) for k, (x, z) in enumerate(P[::max(1, len(P) // 12)])) and seglen(P) > 30:
        # quick test on a few vertices; short lines are tested in full below
        if not any(twin_near(*p, *tang(densify(P, 10), 0)) for p in densify(P, 10)[::3]): continue
    P = densify(P, 10); l['pts'] = P; moved = 0
    for k, (x, z) in enumerate(P):
        hit = twin_near(x, z, *tang(P, k))
        if not hit: continue
        e, lat = hit
        side_mv[key((x, z))].append((x + e[2] * (SL - lat), z + e[3] * (SL - lat)))
        occupied.add((e[6], e[7])); moved += 1
    if moved >= 4: l['x'] = 3; nside += 1
print('side roads made service lanes', nside, 'carriageway vertices served by them', len(occupied), 'moved', apply_moves(side_mv))
# a few vertices either side of a served one count as served too (no new lane squeezed in between)
for (i, k) in list(occupied):
    for d in range(-3, 4): occupied.add((i, k + d))
for ik in occupied:
    if ik in info:
        del info[ik]
        P = lines[ik[0]]['pts']; x, z = P[ik[1]]
        untw[(math.floor(x / 60), math.floor(z / 60))].append((x, z))
info_all = set(info.keys()) | set(occupied)
svc = []
off_by_key = {}
for i in c0:
    l = lines[i]; P = l['pts']; run = []
    def flush():
        global run
        if len(run) >= 2 and seglen(run) > 20:
            m = run[len(run) // 2]
            svc.append({'pts': run, 'w': SL_W_BAZAR if near_bazar(m[0], m[1], FORK + 60) else SL_W})
        run = []
    for k, (x, z) in enumerate(P):
        o = info.get((i, k))
        kk = key((x, z))
        if o is None: f = 0.0
        elif kk in off_by_key: f = None
        else:
            tx, tz = tang(P, k); f = taper(x, z, tx, tz)
        if f is None: q = off_by_key[kk]
        else:
            q = [x + o[0] * SL * f, z + o[1] * SL * f] if o else [x, z]
            if o: off_by_key[kk] = q
        if o is None:
            if run: run.append([x, z]); flush()
            continue
        if not run and k > 0 and (i, k - 1) not in info: run.append(list(P[k - 1]))
        if f == 0.0 and run and (math.dist(q, run[-1]) < 0.01): continue
        run.append(q)
    flush()
# drop the bits that are only the carriageway itself (taper 0 all along)
svc = [s for s in svc if max(min(math.dist(p, q) for q in s['pts'][:1] + s['pts'][-1:]) for p in s['pts']) > 3]
# split to <= 600 m pieces
def pieces(P, maxl=600):
    out = []; cur = [P[0]]; acc = 0
    for a, b in zip(P, P[1:]):
        cur.append(b); acc += math.dist(a, b)
        if acc >= maxl: out.append(cur); cur = [b]; acc = 0
    if len(cur) >= 2: out.append(cur)
    return out
ns = 0
for s in svc:
    for P in pieces(s['pts']):
        lines.append({'c': 1, 'm': 0, 'b': 0, 'h': 8, 'name': 'Service Lane', 'pts': P, 'w': s['w'], 'x': 2}); ns += 1
print('service lanes', ns, 'pieces', round(sum(seglen(s['pts']) for s in svc) / 1000, 1), 'km')
for f in flyovers:
    lines.append({'c': 0, 'm': 0, 'b': 0, 'h': 1, 'name': f['name'], 'pts': f['pts'], 'f': f['f']})

# ---------------------------------------------------------------- 4. no road on top of another
# Two roads that run side by side closer than their half widths (OSM duplicates, a lane beside a bigger road): the smaller one moves out
# sideways to (wA + wB) / 2 + GAP from the bigger one. Not near a junction of the two (roads must meet there). Junction points follow the move.
HW_WIDTH = [7.3, 7.3, 6.7, 5.5, 4.5, 3.7, 3.5, 3.0, 3.5, 3.7, 3, 1.6, 1.6, 1.6, 1.4, 2.5, 1.6, 4]
GAP = 0.8
def width(l):
    if l.get('w'): return l['w']
    h = l['h'] if l['h'] is not None else -1
    if l['name'] in CITY: return 7
    w = HW_WIDTH[h] if 0 <= h < len(HW_WIDTH) else [7, 6, 4, 1.6][l['c']]
    P = l['pts']; m = P[len(P) // 2]
    if h in (5, 6, 9) and town_at(m[0], m[1]): w = 4.5
    return w
def rank(l):
    if l['c'] == 0: return 0
    if l.get('x') in (2, 3): return 1
    return 1 + l['c']
for it in range(2):
    sel = [i for i, l in enumerate(lines) if l['c'] <= 2 and not l['b'] and not l.get('f')]
    for i in sel: lines[i]['W'] = width(lines[i]); lines[i]['R'] = rank(lines[i]); lines[i]['LEN'] = seglen(lines[i]['pts'])
    G = collections.defaultdict(list)
    for i in sel:
        P = lines[i]['pts']
        for s_ in range(len(P) - 1):
            (ax, az), (bx, bz) = P[s_], P[s_ + 1]
            for cx in range(math.floor(min(ax, bx) / 25) - 1, math.floor(max(ax, bx) / 25) + 2):
                for cz in range(math.floor(min(az, bz) / 25) - 1, math.floor(max(az, bz) / 25) + 2): G[(cx, cz)].append((i, s_))
    VG = collections.defaultdict(list)  # 2 m cells: which lines have a vertex there (piece joints are a few cm apart)
    for i in sel:
        for p in lines[i]['pts']: VG[(math.floor(p[0] / 2), math.floor(p[1] / 2))].append((i, p[0], p[1]))
    def shared_near(i, j, x, z, r=30):
        """i and j meet (a vertex of each within 1 m) within r m of (x, z): a junction or the joint of two pieces."""
        for p in lines[i]['pts']:
            if abs(p[0] - x) > r or abs(p[1] - z) > r: continue
            cx, cz = math.floor(p[0] / 2), math.floor(p[1] / 2)
            for a in (cx - 1, cx, cx + 1):
                for b in (cz - 1, cz, cz + 1):
                    for (jj, qx, qz) in VG.get((a, b), ()):
                        if jj == j and math.hypot(qx - p[0], qz - p[1]) < 1.0: return True
        return False
    def above(a, b):  # a has priority over b
        A, B = lines[a], lines[b]
        return (A['R'], -A['LEN'], a) < (B['R'], -B['LEN'], b)
    mv = collections.defaultdict(list); hit_lines = 0
    for i in sel:
        l = lines[i]; P = l['pts']
        # does it overlap anything? (sampled every 5 m)
        bad = False
        for s_ in range(len(P) - 1):
            (ax, az), (bx, bz) = P[s_], P[s_ + 1]; sl = math.dist(P[s_], P[s_ + 1])
            for u in range(int(sl // 5) + 1):
                x, z = ax + (bx - ax) * min(1, u * 5 / max(sl, 1e-6)), az + (bz - az) * min(1, u * 5 / max(sl, 1e-6))
                for (j, t) in G[(math.floor(x / 25), math.floor(z / 25))]:
                    if j == i or not above(j, i): continue
                    Q = lines[j]['pts']; (cx, cz), (dx, dz) = Q[t], Q[t + 1]; ql = math.hypot(dx - cx, dz - cz)
                    if ql < 0.1 or sl < 0.1: continue
                    if abs(((dx - cx) * (bx - ax) + (dz - cz) * (bz - az)) / ql / sl) < 0.8: continue
                    uu = max(0, min(1, ((x - cx) * (dx - cx) + (z - cz) * (dz - cz)) / ql ** 2))
                    dd = math.hypot(cx + (dx - cx) * uu - x, cz + (dz - cz) * uu - z)
                    if 2.0 <= dd < (l['W'] + lines[j]['W']) / 2 + GAP - 0.05 and not shared_near(i, j, x, z):
                        bad = True; break
                if bad: break
            if bad: break
        if not bad: continue
        hit_lines += 1
        P = densify(P, 8); l['pts'] = P
        for k, (x, z) in enumerate(P):
            tx, tz = tang(P, k); push = None
            for (j, t) in G[(math.floor(x / 25), math.floor(z / 25))]:
                if j == i or not above(j, i): continue
                Q = lines[j]['pts']; (cx, cz), (dx, dz) = Q[t], Q[t + 1]; ql = math.hypot(dx - cx, dz - cz)
                if ql < 0.1: continue
                qx, qz = (dx - cx) / ql, (dz - cz) / ql
                if abs(qx * tx + qz * tz) < 0.8: continue
                uu = max(0, min(1, ((x - cx) * qx + (z - cz) * qz) / ql))
                fx, fz = cx + qx * ql * uu, cz + qz * ql * uu
                lat = (x - fx) * -qz + (z - fz) * qx
                need = (l['W'] + lines[j]['W']) / 2 + GAP
                if abs(lat) >= need or abs(lat) < 2.0 or shared_near(i, j, x, z): continue  # < 2 m: the same road twice (OsmRoads.dropDuplicates drops it)
                sg = 1 if lat >= 0 else -1
                d = need - abs(lat)
                if push is None or d > push[2]: push = (-qz * sg, qx * sg, d)
            if push: mv[key((x, z))].append((x + push[0] * push[2], z + push[1] * push[2]))
    print('overlap pass', it, 'lines', hit_lines, 'moved', apply_moves(mv))

# ---------------------------------------------------------------- write (a tile with nothing changed keeps its file as it was)
def same(a, b): return len(a) == len(b) and all(abs(p[0] - q[0]) < 0.005 and abs(p[1] - q[1]) < 0.005 for p, q in zip(a, b))
dirty = set()
for l in lines:
    if 'orig' in l and not same(l['pts'], l['orig']):
        # densified only (nothing moved): back to the original points
        moved = any(min(math.dist(p, q) for q in l['orig']) > 0.05 for p in l['pts']) if len(l['pts']) < 400 else True
        if not moved: l['pts'] = l['orig']
        else: dirty.add(l['tile'])
for l in lines:
    if 'orig' not in l:
        P = l['pts']; mx, mz = (P[0][0] + P[-1][0]) / 2, (P[0][1] + P[-1][1]) / 2
        dirty.add(f't_{math.floor(mx / TILE)}_{math.floor(mz / TILE)}.json')
tiles = {}
for l in lines:
    P = l['pts']
    if len(P) < 2: continue
    mx, mz = (P[0][0] + P[-1][0]) / 2, (P[0][1] + P[-1][1]) / 2
    T = tiles.setdefault((math.floor(mx / TILE), math.floor(mz / TILE)), {'names': [], 'nm': {}, 'lines': []})
    if 'orig' in l and l['pts'] is l['orig']:
        rec = dict(l['raw'])
        if 'n' in rec: del rec['n']
        if l['name']:
            if l['name'] not in T['nm']: T['nm'][l['name']] = len(T['names']); T['names'].append(l['name'])
            rec['n'] = T['nm'][l['name']]
        T['lines'].append(rec); continue
    rec = {'c': l['c'], 'm': l['m']}
    if l['b']: rec['b'] = 1
    if l['name']:
        if l['name'] not in T['nm']: T['nm'][l['name']] = len(T['names']); T['names'].append(l['name'])
        rec['n'] = T['nm'][l['name']]
    if l['h'] is not None: rec['h'] = l['h']
    if l.get('w'): rec['w'] = l['w']
    if l.get('x'): rec['x'] = l['x']
    if l.get('f'): rec['f'] = l['f']
    R = [(round(x, 1), round(z, 1)) for x, z in P]
    flat = [R[0][0], R[0][1]]
    for a, b in zip(R, R[1:]): flat += [round(b[0] - a[0], 1), round(b[1] - a[1], 1)]
    rec['p'] = flat
    T['lines'].append(rec)
os.makedirs(OUT, exist_ok=True)
for f in glob.glob(OUT + '/t_*.json'): os.remove(f)
import shutil
for (i, j), T in tiles.items():
    fn = f't_{i}_{j}.json'
    if fn not in dirty and os.path.exists(IN + '/' + fn) and os.path.abspath(IN) != os.path.abspath(OUT): shutil.copy(IN + '/' + fn, OUT + '/' + fn); continue
    json.dump({'names': T['names'], 'lines': T['lines']}, open(f'{OUT}/t_{i}_{j}.json', 'w'), separators=(',', ':'))
index['tiles'] = sorted(f'{i}_{j}' for i, j in tiles)
# BUS STANDS (bazars): the flyover bazars + every place where a zila / upazila road (or bigger) meets a divided highway; there the service lanes
# come up to the carriageway level (RoadLift)
TV = collections.defaultdict(list)
for (i, k) in info_all:
    P = lines[i]['pts']
    if 0 <= k < len(P): TV[(math.floor(P[k][0] / 20), math.floor(P[k][1] / 20))].append((P[k], tang(P, k)))
stands = [[float(x), float(z)] for _, x, z in BAZARS]
for l in lines:
    if l['c'] > 1 or l.get('x') or l.get('f') or l['b']: continue
    P = l['pts']
    for p, t in ((P[0], tang(P, 0)), (P[-1], tang(P, len(P) - 1))):
        if any(math.dist(p, q) < 6 and abs(t[0] * u[0] + t[1] * u[1]) < 0.75 for a in (-1, 0, 1) for b in (-1, 0, 1) for q, u in TV.get((math.floor(p[0] / 20) + a, math.floor(p[1] / 20) + b), ())):
            if all(math.dist(p, q) > 150 for q in stands): stands.append([round(p[0], 1), round(p[1], 1)])
index['stands'] = stands
print('bus stands', len(stands))
json.dump(index, open(OUT + '/index.json', 'w'), separators=(',', ':'))
print('tiles', len(tiles), 'changed', len(dirty))
