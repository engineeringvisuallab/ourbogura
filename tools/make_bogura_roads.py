# Our Bogura REAL ROADS, stage 1 (Roktim 2026-12-04): the Bogura town streets, the highways, the service lanes and the zila (secondary) roads
# become EVCity-style roads (asphalt ribbon of the EVCity road shader, src/bogura/roads/BoguraRoadNet.ts). The OSM tiles (after
# make_bogura_highway.py) are the map; this tool
#   1. joins the 600 m OSM pieces into whole roads (bridges stay OSM pieces: the old layer draws their decks),
#   2. turns the two carriageways of a divided road into ONE road on the common centre line with a median (EVCity cross-section),
#   3. smooths every road to the design radius of its class (Roktim: highway 250 m, in town 120; zila 120; town street 25). Junction points stay
#      where they are, no point moves more than the MAXDEV of its class off the OSM line,
#   4. gives every road a NUMBER: N5/k for the Dhaka - Rangpur highway, H-01.. other highways, Z-001.. zila roads, SL-001.. service lanes,
#      S-0001.. town streets. Numbers are kept between runs (tools/bogura_road_numbers.json), so a correction never renumbers the map,
#   5. applies the CORRECTIONS of tools/bogura_road_edits.json (by road number: delete, new centre line, new road),
#   6. writes the smoothed roads back into the tiles ('r': 1), so the ground (RoadLift), the trees, the props and the AI cars follow the
#      same smooth lines; side roads that ended on a carriageway that moved move with it.
# Output: <osm out>/t_*.json + src/bogura/roads/BoguraRoadData.ts
# Usage: python3 tools/make_bogura_roads.py <osm-roads in (make_bogura_highway.py output)> <osm-roads out>
import bisect, json, glob, os, math, collections, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IN, OUTT = sys.argv[1], sys.argv[2]
OUT = ROOT + '/src/bogura/roads/BoguraRoadData.ts'
NUMBERS = ROOT + '/tools/bogura_road_numbers.json'
EDITS = ROOT + '/tools/bogura_road_edits.json'
TILE = 5000.0
# divided roads (make_bogura_highway.py C / C_CITY). HIGHWAY = Roktim's real Dhaka - Bogura - Rangpur section: 10 m carriageway (2 x 3.65 m
# lanes, 0.5 m inner and 2.2 m outer paved shoulder), 1 m median. CITY divided roads: 7.3 m carriageway, 2.2 m median.
CITY = ('Sherpur Road', 'Rangpur Road', 'College Road', 'Shantahar Road')
C_HWY, C_CITY = 5.5, 4.75
def c_axis(name): return C_CITY if name in CITY else C_HWY
# [halfWidth, medianHalf, laneW, shyOuter, lanesPerDir], gravel shoulder, tile width of one carriageway
SEC_HWY = ([10.5, 0.5, 3.65, 2.2, 2], 3.0, 10.0)
SEC_CITY = ([8.9, 1.1, 3.65, 0.5, 2], 3.0, 7.3)
# Roktim: the Bogura - Naogaon road is 4 lane (2 x 3.5 m each way, 1 m median, 1 m paved shoulder): one centre line
NAOGAON = 'Bogra - Naogaon Highway'
SEC_4LANE = [8.8, 0.5, 3.5, 1.0, 2]
# Bogura - Naogaon road (Roktim 2026-12-04): 10 m two lane road; 4 lanes + a service lane each side at the thana bus stands
NAO_NORMAL = [5.0, 0, 5.0, 0, 1]
NAO_STANDS = {'Dhupchanchia': (-19281.0, -2993.0), 'Santahar': (-39714.0, 4839.0)}
NAO_ZONE, NAO_TAPER, NAO_SL_OFF = 400.0, 80.0, 8.8 + 3.0 + 2.5
N5 = re.compile(r'dhaka.*(bogura|bogra|rangpur)|rangpur.*(bogra|bogura)|(bogra|bogura).*rangpur', re.I)

def bogura_town(x, z):
    ex, ez = x / 3000, (z + 400) / 4800
    return ex * ex + ez * ez < 1

# ---------------------------------------------------------------- load
lines = []
for f in sorted(glob.glob(IN + '/t_*.json')):
    d = json.load(open(f))
    for li, l in enumerate(d['lines']):
        q = l['p']; x, z = q[0], q[1]; P = [[x, z]]
        for k in range(2, len(q), 2): x += q[k]; z += q[k + 1]; P.append([x, z])
        lines.append({'tile': os.path.basename(f), 'raw': l, 'c': l['c'], 'h': l.get('h', -1), 'name': d['names'][l['n']] if 'n' in l else None,
                      'b': l.get('b', 0), 'x': l.get('x'), 'fly': 'f' in l, 'w': l.get('w'), 'm': l.get('m', 0), 'pts': P})
        if l.get('r'): sys.exit('input already converted (r:1 lines): give the make_bogura_highway.py output')
index = json.load(open(IN + '/index.json'))
def seglen(P): return sum(math.dist(a, b) for a, b in zip(P, P[1:]))
def mid(P): return P[len(P) // 2]
def stage1(l):
    if l['fly'] or l['b']: return False
    # stage 1 (highways, service lanes, zila roads, town streets) + stage 2 (Roktim 2026-12-04: "baki road gula"): every OSM road
    return l['c'] <= 2
S = [i for i, l in enumerate(lines) if stage1(l)]
print('stage-1 pieces', len(S), round(sum(seglen(lines[i]['pts']) for i in S) / 1000), 'km')

# ---------------------------------------------------------------- 1. whole roads (chains of pieces)
def ident(l): return (l['c'], l['h'] if l['c'] != 0 else 0, l['name'], l['x'] in (2, 3))
EG = collections.defaultdict(list)
for i in S:
    P = lines[i]['pts']
    for e, p in ((0, P[0]), (1, P[-1])): EG[(math.floor(p[0]), math.floor(p[1]))].append((i, e, p[0], p[1]))
def ends_at(p, r=1.0):
    cx, cz = math.floor(p[0]), math.floor(p[1])
    return [e for a in (cx - 1, cx, cx + 1) for b in (cz - 1, cz, cz + 1) for e in EG.get((a, b), ()) if math.hypot(e[2] - p[0], e[3] - p[1]) < r]
def tdir(P, end):
    a, b = (P[0], P[1]) if end == 0 else (P[-2], P[-1])
    dx, dz = b[0] - a[0], b[1] - a[1]; n = math.hypot(dx, dz) or 1
    return dx / n, dz / n
def nxt(i):
    P = lines[i]['pts']; t = tdir(P, 1)
    c = [e for e in ends_at(P[-1]) if e[0] != i and ident(lines[e[0]]) == ident(lines[i])]
    if len(c) != 1 or c[0][1] != 0: return None
    j = c[0][0]; u = tdir(lines[j]['pts'], 0)
    return j if t[0] * u[0] + t[1] * u[1] > 0.5 else None
nexts = {i: nxt(i) for i in S}
prevs = collections.Counter(j for j in nexts.values() if j is not None)
used = set(); chains = []
for i in sorted(S, key=lambda k: prevs[k]):
    if i in used: continue
    ch = [i]; used.add(i); j = nexts[i]
    while j is not None and j not in used: ch.append(j); used.add(j); j = nexts[j]
    chains.append(ch)
chain_of = {i: ci for ci, ch in enumerate(chains) for i in ch}
print('chains', len(chains))

def chain_pts(ch):
    P = []
    for i in ch:
        Q = lines[i]['pts']
        if P and math.dist(P[-1], Q[0]) < 1.0: Q = Q[1:]
        P += [list(q) for q in Q]
    return P

# ---------------------------------------------------------------- junction vertices (fixed when smoothing)
VG = collections.defaultdict(list)
for i, l in enumerate(lines):
    for p in l['pts']: VG[(math.floor(p[0] / 2), math.floor(p[1] / 2))].append((i, p[0], p[1]))
def is_junction(p, own):
    cx, cz = math.floor(p[0] / 2), math.floor(p[1] / 2)
    for a in (cx - 1, cx, cx + 1):
        for b in (cz - 1, cz, cz + 1):
            for (j, x, z) in VG.get((a, b), ()):
                if j not in own and math.hypot(x - p[0], z - p[1]) < 1.0: return True
    return False

def densify(P, F, step=5.0):
    """Extra points every <= step m; the original points (and their fixed flags F) stay."""
    out, fo = [list(P[0])], [F[0]]
    for k in range(1, len(P)):
        a, b = P[k - 1], P[k]; d = math.dist(a, b)
        if d < 0.05: fo[-1] = fo[-1] or F[k]; continue
        n = max(1, math.ceil(d / step))
        for s in range(1, n): out.append([a[0] + (b[0] - a[0]) * s / n, a[1] + (b[1] - a[1]) * s / n]); fo.append(False)
        out.append(list(b)); fo.append(F[k])
    return out, fo

def smooth_to_radius(P, fixed, R, maxdev):
    """Curvature-limited smoothing: points on a curve tighter than R move toward the chord (never more than maxdev off the OSM line)."""
    O = [p[:] for p in P]; n = len(P)
    if n < 5: return P
    for it in range(400):
        moved = 0
        for i in range(2, n - 2):
            if fixed[i]: continue
            a, b, c = P[i - 2], P[i], P[i + 2]
            ab, bc, ca = math.dist(a, b), math.dist(b, c), math.dist(c, a)
            cr = abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
            r = ab * bc * ca / (2 * cr) if cr > 1e-9 else 1e9
            if r >= R: continue
            mx, mz = (P[i - 1][0] + P[i + 1][0]) / 2, (P[i - 1][1] + P[i + 1][1]) / 2
            nx, nz = b[0] + (mx - b[0]) * 0.5, b[1] + (mz - b[1]) * 0.5
            dx, dz = nx - O[i][0], nz - O[i][1]; d = math.hypot(dx, dz)
            if d > maxdev: nx, nz = O[i][0] + dx / d * maxdev, O[i][1] + dz / d * maxdev
            if abs(nx - b[0]) + abs(nz - b[1]) > 0.002: P[i] = [nx, nz]; moved += 1
        if not moved: break
    return P

def simplify(P, fixed, tol=0.08):
    """Douglas-Peucker between the fixed points (they all stay)."""
    keep = [False] * len(P); keep[0] = keep[-1] = True
    for k, f in enumerate(fixed):
        if f: keep[k] = True
    marks = [k for k, f in enumerate(keep) if f]
    st = list(zip(marks, marks[1:]))
    while st:
        a, b = st.pop()
        if b - a < 2: continue
        (ax, az), (bx, bz) = P[a], P[b]; L = math.hypot(bx - ax, bz - az) or 1e-9
        dm, im = 0, -1
        for i in range(a + 1, b):
            d = abs((P[i][0] - ax) * (bz - az) - (P[i][1] - az) * (bx - ax)) / L
            if d > dm: dm, im = d, i
        if dm > tol: keep[im] = True; st += [(a, im), (im, b)]
    return [p for p, k in zip(P, keep) if k]

def tangent(P, k):
    a, b = P[max(0, k - 1)], P[min(len(P) - 1, k + 1)]
    tx, tz = b[0] - a[0], b[1] - a[1]; l = math.hypot(tx, tz) or 1
    return tx / l, tz / l

def nearest_on(P, p):
    """(distance, segment index, foot point) of p on polyline P"""
    best = (1e18, 0, P[0])
    for k in range(len(P) - 1):
        (ax, az), (bx, bz) = P[k], P[k + 1]; dx, dz = bx - ax, bz - az; l2 = dx * dx + dz * dz or 1e-12
        u = min(1, max(0, ((p[0] - ax) * dx + (p[1] - az) * dz) / l2)); fx, fz = ax + dx * u, az + dz * u
        d = math.hypot(fx - p[0], fz - p[1])
        if d < best[0]: best = (d, k, [fx, fz])
    return best

# ---------------------------------------------------------------- 2. divided roads -> one centre line with a median
CG = collections.defaultdict(list)
c0 = [i for i in S if lines[i]['c'] == 0]
for i in c0:
    P = lines[i]['pts']
    for s in range(len(P) - 1):
        (ax, az), (bx, bz) = P[s], P[s + 1]
        for cx in range(math.floor(min(ax, bx) / 50) - 1, math.floor(max(ax, bx) / 50) + 2):
            for cz in range(math.floor(min(az, bz) / 50) - 1, math.floor(max(az, bz) / 50) + 2): CG[(cx, cz)].append((i, s))
def partner(own, x, z, tx, tz):
    best = None; bd = 14.0
    for (j, s) in CG.get((math.floor(x / 50), math.floor(z / 50)), ()):
        if j in own: continue
        P = lines[j]['pts']; (ax, az), (bx, bz) = P[s], P[s + 1]
        dx, dz = bx - ax, bz - az; l2 = dx * dx + dz * dz
        if l2 < 1e-6: continue
        l = math.sqrt(l2)
        if (dx * tx + dz * tz) / l > -0.9: continue
        u = ((x - ax) * dx + (z - az) * dz) / l2
        if u < -0.02 or u > 1.02: continue
        u = min(max(u, 0), 1); px, pz = ax + dx * u, az + dz * u
        d = math.hypot(px - x, pz - z)
        if 6 <= d < bd: bd = d; best = (px, pz, j)
    return best
def is_east(tx, tz): return tx * 0.93 + tz * 0.37 > 0

roads = []
c0runs = {}  # chain id -> (P, F, kinds, runs) of a highway chain
for ci, ch in enumerate(chains):
    l0 = lines[ch[0]]
    own = set(ch)
    P0 = chain_pts(ch)
    F0 = [k in (0, len(P0) - 1) or is_junction(p, own) for k, p in enumerate(P0)]
    P, F = densify(P0, F0)
    base = {'c': l0['c'], 'h': l0['h'], 'name': l0['name'], 'w': l0['w'], 'm': l0['m'], 'x': l0['x'], 'chain': ci}
    if l0['c'] != 0:
        roads.append(dict(base, kind='one', sl=l0['x'] in (2, 3), pts=P, fixed=F))
        continue
    # walk the carriageway: twinned stretches become a divided road (built from the carriageway heading "east-ish")
    kinds = []
    for k, (x, z) in enumerate(P):
        tx, tz = tangent(P, k)
        pb = partner(own, x, z, tx, tz)
        if pb:
            side = 1 if (x - pb[0]) * -tz + (z - pb[1]) * tx > 0 else -1  # own carriageway on the left (+1) / right (-1) of the axis
            kinds.append(['div', [(x + pb[0]) / 2, (z + pb[1]) / 2], side, chain_of.get(pb[2], -1)])
        else: kinds.append(['one', None, 0, -1])
    # runs; short runs (< 60 m) join their neighbours (no 10 m single blips inside a divided road)
    runs = []
    for k, kd in enumerate(kinds):
        if not runs or runs[-1][0] != kd[0]: runs.append([kd[0], k, k])
        else: runs[-1][2] = k
    changed = True
    while changed and len(runs) > 1:
        changed = False
        for r_i, r in enumerate(runs):
            if seglen(P[r[1]:r[2] + 1]) < 60:
                nb = runs[r_i - 1] if r_i > 0 else runs[r_i + 1]
                r[0] = nb[0]; changed = True
                merged = []
                for q in runs:
                    if merged and merged[-1][0] == q[0]: merged[-1][2] = q[2]
                    else: merged.append(q)
                runs = merged
                break
    for r_i in range(1, len(runs)): runs[r_i][1] = runs[r_i - 1][2]  # neighbouring runs share their boundary point
    c0runs[ci] = (P, F, base)
    for kind, a, b in runs:
        if kind != 'div' or not is_east(P[b][0] - P[a][0], P[b][1] - P[a][1]): continue
        ks = [k for k in range(a, b + 1) if kinds[k][0] == 'div']
        side = collections.Counter(kinds[k][2] for k in ks).most_common(1)[0][0]
        axis = []
        for k in range(a, b + 1):
            if kinds[k][0] == 'div': axis.append(kinds[k][1])
            else:  # a blip without a partner: its own point moved C toward the axis
                tx, tz = tangent(P, k); ca = c_axis(l0['name']); axis.append([P[k][0] + tz * side * ca, P[k][1] - tx * side * ca])
        partners = collections.Counter(kinds[k][3] for k in ks if kinds[k][3] >= 0)
        pch = partners.most_common(1)[0][0] if partners else -1
        roads.append(dict(base, kind='div', sl=False, pts=axis, fixed=[False] * len(axis), side=side, own_chain=ci, partner_chain=pch, ends=(P[a], P[b])))
# divided axis: fixed where either carriageway has a junction vertex (or a chain end)
anchors_of = collections.defaultdict(list)
for ci, ch in enumerate(chains):
    if lines[ch[0]]['c'] != 0: continue
    own = set(ch); P0 = chain_pts(ch)
    for k, p in enumerate(P0):
        if k in (0, len(P0) - 1) or is_junction(p, own): anchors_of[ci].append(p)
for r in roads:
    if r['kind'] != 'div': continue
    A = r['pts']; fx = r['fixed']; fx[0] = fx[-1] = True
    G = collections.defaultdict(list)
    for k, p in enumerate(A): G[(math.floor(p[0] / 10), math.floor(p[1] / 10))].append(k)
    r['anchors'] = []
    for chs, sgn in ((r['own_chain'], 1), (r['partner_chain'], -1)):
        for p in anchors_of.get(chs, ()):
            best, bk = 7.0, -1
            for a2 in (-1, 0, 1):
                for b2 in (-1, 0, 1):
                    for k in G.get((math.floor(p[0] / 10) + a2, math.floor(p[1] / 10) + b2), ()):
                        d = math.dist(A[k], p)
                        if d < best: best, bk = d, k
            if bk >= 0:
                for k in range(max(0, bk - 1), min(len(A), bk + 2)): fx[k] = True
                r['anchors'].append((p, sgn))

# ---------------------------------------------------------------- 3. design radius
HW = [7.3, 7.3, 6.7, 5.5, 4.5, 3.7, 3.5, 3.0, 3.5, 3.7, 3, 1.6, 1.6, 1.6, 1.4, 2.5, 1.6, 4]
def design(r):
    town = bogura_town(*mid(r['pts']))
    if r['c'] == 0: return (120, 6) if town else (250, 15)
    if r['sl']: return 120, 1.5
    if r['h'] == 3: return (60, 3) if town else (120, 8)
    if r['h'] == 4: return 60, 3
    if not town and r['c'] == 2: return 20, 3  # village road (Roktim: 20 m)
    return 25, 3
devs = []
def smooth_road(r):
    R, dev = design(r)
    O = [p[:] for p in r['pts']]
    r['pts'] = smooth_to_radius(r['pts'], r['fixed'], R, dev)
    devs.append(max(math.dist(a, b) for a, b in zip(O, r['pts'])))
for r in roads: smooth_road(r)

# carriageways of the divided roads (tile lines) + where their junction vertices moved
moves = []
def offset(A, s, ca):
    out = []
    for k, p in enumerate(A):
        tx, tz = tangent(A, k); out.append([p[0] - tz * s * ca, p[1] + tx * s * ca])
    return out
CWG = collections.defaultdict(list)  # 20 m cells -> (carriageway line, chain it was built for)
for r in roads:
    if r['kind'] != 'div': continue
    A = r['pts']
    ca = c_axis(r['name'])
    cw = {1: offset(A, r['side'], ca), -1: offset(A, -r['side'], ca)}  # own carriageway (same direction) / partner (reversed below)
    cw[1][0], cw[1][-1] = list(r['ends'][0]), list(r['ends'][1])  # the own carriageway ends exactly where the single stretches go on
    fixedcw = {1: [False] * len(A), -1: [False] * len(A)}
    for p, sgn in r['anchors']:
        L = cw[sgn]; d, k, foot = nearest_on(L, p)
        if d > 3.0: continue
        if math.dist(foot, L[0]) < 0.3 or math.dist(foot, L[-1]) < 0.3: continue
        L.insert(k + 1, foot); fixedcw[sgn].insert(k + 1, True)
        moves.append((p, foot))
    for s in (1, -1): fixedcw[s][0] = fixedcw[s][-1] = True
    r['cw'] = [simplify(cw[1], fixedcw[1], 0.05), simplify(cw[-1], fixedcw[-1], 0.05)[::-1]]
    for L, chn in ((cw[1], r['own_chain']), (cw[-1][::-1], r['partner_chain'])):
        for k in range(len(L) - 1):
            m = ((L[k][0] + L[k + 1][0]) / 2, (L[k][1] + L[k + 1][1]) / 2)
            CWG[(math.floor(m[0] / 20), math.floor(m[1] / 20))].append((L, k))
def covered(p, t):
    """a carriageway of a divided road already runs here (same direction, < 2.5 m)"""
    cx, cz = math.floor(p[0] / 20), math.floor(p[1] / 20)
    for a2 in (-1, 0, 1):
        for b2 in (-1, 0, 1):
            for L, k in CWG.get((cx + a2, cz + b2), ()):
                (ax, az), (bx, bz) = L[k], L[k + 1]; dx, dz = bx - ax, bz - az; l2 = dx * dx + dz * dz or 1e-12
                u = ((p[0] - ax) * dx + (p[1] - az) * dz) / l2
                if u < -0.05 or u > 1.05: continue
                u = min(1, max(0, u))
                if math.hypot(ax + dx * u - p[0], az + dz * u - p[1]) < 2.5 and (dx * t[0] + dz * t[1]) / math.sqrt(l2) > 0.7: return True
    return False
# the single stretches of the highway chains: whatever no divided road covers
nsingle = 0
for ci, (P, F, base) in c0runs.items():
    cov = [covered(p, tangent(P, k)) for k, p in enumerate(P)]
    k = 0
    while k < len(P):
        if cov[k]: k += 1; continue
        a = k
        while k < len(P) and not cov[k]: k += 1
        b = k - 1
        a2, b2 = max(0, a - 1), min(len(P) - 1, b + 1)  # one covered point each side: the stretch reaches the carriageway end
        if seglen(P[a2:b2 + 1]) < 15: continue
        ff = F[a2:b2 + 1]; ff[0] = ff[-1] = True
        r = dict(base, kind='one', sl=False, pts=[p[:] for p in P[a2:b2 + 1]], fixed=ff)
        roads.append(r); smooth_road(r); nsingle += 1
print('roads', len(roads), 'divided', sum(1 for r in roads if r['kind'] == 'div'), 'single highway stretches', nsingle)
print('smoothing: roads moved > 1 m', sum(1 for d in devs if d > 1), ' > 5 m', sum(1 for d in devs if d > 5), ' max', round(max(devs), 1), 'm')

# a single highway stretch that ends near (< 8 m) a carriageway end / another road end but not on it: its end moves there (blended over 40 m)
ENDS = collections.defaultdict(list)
def add_end(p): ENDS[(math.floor(p[0] / 10), math.floor(p[1] / 10))].append(p)
for r in roads:
    if r['kind'] == 'div':
        for L in r['cw']: add_end(L[0]); add_end(L[-1])
    else: add_end(r['pts'][0]); add_end(r['pts'][-1])
C0S = set(i for i in S if lines[i]['c'] == 0)
def on_vertex(p):
    """a line that stays (a bridge, a side road) has a vertex here"""
    cx, cz = math.floor(p[0] / 2), math.floor(p[1] / 2)
    return any(j not in C0S and math.dist(p, (x, z)) < 1.6 for a2 in (-1, 0, 1) for b2 in (-1, 0, 1) for (j, x, z) in VG.get((cx + a2, cz + b2), ()))
nsnap = 0
for r in roads:
    if r['kind'] != 'one' or r['c'] != 0: continue
    for e in (0, -1):
        p = r['pts'][e]
        best, bq = 8.0, None
        for a2 in (-1, 0, 1):
            for b2 in (-1, 0, 1):
                for q in ENDS.get((math.floor(p[0] / 10) + a2, math.floor(p[1] / 10) + b2), ()):
                    d = math.dist(p, q)
                    if q is not p and 0.3 < d < best: best, bq = d, q
        if bq is None or on_vertex(p): continue
        dx, dz = bq[0] - p[0], bq[1] - p[1]
        P = r['pts'] if e == 0 else r['pts'][::-1]
        acc = 0.0
        for k in range(len(P)):
            if k: acc += math.dist(P[k - 1], P[k])
            if acc > 40: break
            w = 1 - acc / 40
            P[k][0] += dx * w; P[k][1] += dz * w
        nsnap += 1
print('highway stretch ends joined to a carriageway', nsnap)
for r in roads: r['draw'] = simplify(r['pts'], r['fixed'])

# NAOGAON ROAD BUS STANDS: where the road passes a thana bus stand it is 4 lanes for NAO_ZONE m each way (+ NAO_TAPER m widening) with a
# service lane on both sides
def arc(P):
    c = [0.0]
    for a, b in zip(P, P[1:]): c.append(c[-1] + math.dist(a, b))
    return c
def at_arc(P, c, s):
    s = min(max(s, 0.0), c[-1])
    k = max(0, min(len(P) - 2, bisect.bisect_right(c, s) - 1))
    t = (s - c[k]) / ((c[k + 1] - c[k]) or 1)
    return [P[k][0] + (P[k + 1][0] - P[k][0]) * t, P[k][1] + (P[k + 1][1] - P[k][1]) * t]
def cut_arc(P, c, a, b):
    Q = [at_arc(P, c, a)] + [p[:] for p, s in zip(P, c) if a < s < b] + [at_arc(P, c, b)]
    return Q
def stand_on(P):
    """[(name, arc of the stand)] of the bus stands this line passes (within 150 m)"""
    c = arc(P); res = []
    for nm, q in NAO_STANDS.items():
        best = None
        for k in range(len(P) - 1):
            (ax, az), (bx, bz) = P[k], P[k + 1]; dx, dz = bx - ax, bz - az; l2 = dx * dx + dz * dz or 1e-12
            u = min(1, max(0, ((q[0] - ax) * dx + (q[1] - az) * dz) / l2)); d = math.hypot(ax + dx * u - q[0], az + dz * u - q[1])
            if best is None or d < best[0]: best = (d, c[k] + u * math.sqrt(l2))
        if best and best[0] < 150: res.append((nm, best[1]))
    return res
def nao_parts(P):
    """[(points, sec, shoulder, taper (hw0, hw1) or None, (start is a split, end is a split))] of a single Naogaon road line"""
    c = arc(P); L = c[-1]
    marks = []  # (arc, half width there)
    for nm, sc in stand_on(P):
        marks += [(sc - NAO_ZONE - NAO_TAPER, 5.0), (sc - NAO_ZONE, 8.8), (sc + NAO_ZONE, 8.8), (sc + NAO_ZONE + NAO_TAPER, 5.0)]
    def hw(s):
        for (a, ha), (b, hb) in zip(marks, marks[1:]):
            if a <= s <= b: return ha + (hb - ha) * (s - a) / ((b - a) or 1)
        return 5.0
    cuts = sorted(set([0.0, L] + [min(max(m, 0.0), L) for m, _ in marks]))
    parts = []
    for a, b in zip(cuts, cuts[1:]):
        if b - a < 1.0: continue
        h0, h1 = hw(a + 0.01), hw(b - 0.01)
        if abs(h0 - h1) > 0.05: sec, sh, tp = [8.8, 0, 8.8, 0, 1], 3.0, (round(h0, 2), round(h1, 2))
        elif h0 > 7: sec, sh, tp = SEC_4LANE, 3.0, None
        else: sec, sh, tp = NAO_NORMAL, 3.0, None
        parts.append((cut_arc(P, c, a, b), sec, sh, tp, (a > 0.5, b < L - 0.5)))
    return parts
nsl = 0
for r in [r for r in roads if r['kind'] == 'one' and r['name'] == NAOGAON]:
    P = r['draw']; c = arc(P); L = c[-1]
    for nm, sc in stand_on(P):
        a0, a1 = max(0.0, sc - NAO_ZONE - NAO_TAPER), min(L, sc + NAO_ZONE + NAO_TAPER)
        print('Naogaon road bus stand', nm, 'arc', round(sc), 'of', round(L), ' 4 lane', round(a0), '..', round(a1))
        for side in (1, -1):
            Q = []
            s = a0
            while s <= a1 + 0.01:
                d = min(s - (sc - NAO_ZONE - NAO_TAPER), (sc + NAO_ZONE + NAO_TAPER) - s)
                t = min(1.0, max(0.0, d / NAO_TAPER)); t = t * t * (3 - 2 * t)
                off = 7.5 + (NAO_SL_OFF - 7.5) * t
                p0, p1 = at_arc(P, c, s - 5), at_arc(P, c, s + 5); tx, tz = p1[0] - p0[0], p1[1] - p0[1]; l = math.hypot(tx, tz) or 1
                p = at_arc(P, c, s); Q.append([p[0] + tz / l * off * side, p[1] - tx / l * off * side])
                s += 5.0
            roads.append({'kind': 'one', 'c': 1, 'h': 8, 'x': 2, 'sl': True, 'w': 5.0, 'm': 0, 'name': None, 'pts': Q, 'draw': Q,
                          'fixed': [True] + [False] * (len(Q) - 2) + [True], 'chain': -1})
            nsl += 1
print('Naogaon road service lanes', nsl)
print('junction vertices on rebuilt carriageways', len(moves), ' moved > 0.5 m', sum(1 for a, b in moves if math.dist(a, b) > 0.5), ' max', round(max((math.dist(a, b) for a, b in moves), default=0), 2), 'm')
MG = collections.defaultdict(list)
for a, b in moves: MG[(math.floor(a[0]), math.floor(a[1]))].append((a, b))
def moved(p):
    cx, cz = math.floor(p[0]), math.floor(p[1])
    for a2 in (-1, 0, 1):
        for b2 in (-1, 0, 1):
            for a, b in MG.get((cx + a2, cz + b2), ()):
                if math.dist(a, p) < 0.6: return [p[0] + b[0] - a[0], p[1] + b[1] - a[1]]
    return p

# ---------------------------------------------------------------- 4. numbers (kept between runs: signature = kind + class + rounded ends)
reg = json.load(open(NUMBERS)) if os.path.exists(NUMBERS) else {}
def sig(r):
    P = r['pts']; a = (round(P[0][0] / 10), round(P[0][1] / 10)); b = (round(P[-1][0] / 10), round(P[-1][1] / 10))
    return f"{r['kind']}|{r['c']}|{r['h']}|{int(bool(r['sl']))}|{min(a, b)}|{max(a, b)}"
cnt = collections.Counter()
for v in reg.values():
    m = re.match(r'([A-Z]+[0-9]?)[-/](\d+)$', v)
    if m: cnt[m.group(1)] = max(cnt[m.group(1)], int(m.group(2)))
def prefix(r):
    town = bogura_town(*mid(r['pts']))
    if r['c'] == 0 and r['name'] and N5.search(r['name']): return 'N5', '/', 1
    if r['c'] == 0: return 'H', '-', 2
    if r['sl']: return 'SL', '-', 3
    if r['h'] == 3 and not town: return 'Z', '-', 3
    if town and (r['c'] <= 1 or r['h'] in (4, 5, 6, 9)): return 'S', '-', 4
    if r['c'] == 1: return 'U', '-', 4  # upazila road
    return 'V', '-', 5  # union / village road
newreg, usedno = {}, set()
for r in sorted(roads, key=lambda r: -seglen(r['pts'])):
    s = sig(r)
    if s in reg and reg[s] not in usedno: no = reg[s]
    else:
        pf, sep, nd = prefix(r)
        cnt[pf] += 1; no = f'{pf}{sep}{cnt[pf]:0{nd}d}'
    newreg[s] = no; usedno.add(no); r['no'] = no
json.dump(newreg, open(NUMBERS, 'w'), indent=0, sort_keys=True)
print('numbers', dict(collections.Counter(re.match(r'[A-Z]+[0-9]?', r['no']).group(0) for r in roads)))

# ---------------------------------------------------------------- 5. corrections (tools/bogura_road_edits.json)
edits = json.load(open(EDITS)) if os.path.exists(EDITS) else {}
byno = {r['no']: r for r in roads}
for no in edits.get('delete', []):
    if no in byno: byno[no]['deleted'] = True
    else: print('EDIT: no road', no)
for no, pts in edits.get('reshape', {}).items():
    if no not in byno: print('EDIT: no road', no); continue
    r = byno[no]; r['pts'] = r['draw'] = [list(p) for p in pts]
    if r['kind'] == 'div': ca = c_axis(r['name']); r['cw'] = [offset(r['pts'], r['side'], ca), offset(r['pts'], -r['side'], ca)[::-1]]
for a in edits.get('add', []):
    cls = a.get('cls', 'town')
    roads.append({'kind': 'one', 'c': 0 if cls == 'hwy' else 1, 'h': {'hwy': 1, 'zila': 3, 'sl': 8, 'town': 5}[cls], 'name': a.get('name'), 'w': a.get('w'),
                  'm': 0, 'x': 2 if cls == 'sl' else None, 'sl': cls == 'sl', 'pts': a['pts'], 'draw': a['pts'], 'no': a['no'], 'chain': -1})
roads = [r for r in roads if not r.get('deleted')]

# ---------------------------------------------------------------- 6a. EVCity road data
def cls_of(r):
    if r['c'] == 0: return 'hwy'
    if r['sl']: return 'sl'
    pf = r['no'][0]
    return 'zila' if pf in 'ZU' else 'town' if pf == 'S' else 'village'
SATMATHA = (8.8, -2.16)  # the centre of the seven-road junction (Satmatha mor)
def at_satmatha(r):
    return min(math.dist(r['pts'][0], SATMATHA), math.dist(r['pts'][-1], SATMATHA)) < 40
def width(r):
    town = bogura_town(*mid(r['pts']))
    if r['sl']: return r.get('w') or 5.5  # service lane (make_bogura_highway.py SL_W)
    # the roads that meet at Satmatha are wide city roads (Roktim's satellite image), not narrow lanes
    if at_satmatha(r): return max(r.get('w') or 0, 9.0)
    w = r.get('w') or (7 if r['name'] in CITY else HW[r['h']] if 0 <= r['h'] < len(HW) else 5.5)
    if r['c'] in (1, 2) and town and r['h'] in (5, 6, 9): w = min(w, 4.5)
    return w
# Roktim 2026-12-06: 3 m gravel shoulder beside a highway / zila / town road, 1 - 1.5 m beside a village road, then the embankment slope
SHOULDER = {'hwy': 3.0, 'sl': 2.0, 'zila': 3.0, 'town': 3.0, 'village': 1.25}
def section(r):
    """(EVCity section, gravel shoulder) of a road"""
    if r['kind'] == 'div':
        sec, sh, _ = SEC_CITY if r['name'] in CITY else SEC_HWY
        return sec, sh
    if r['c'] == 0 and r['name'] == NAOGAON: return NAO_NORMAL, 3.0
    w = width(r)
    return [round(w / 2, 2), 0, round(w / 2, 2), 0, 1], SHOULDER[cls_of(r)]
# JUNCTIONS: a smaller road stops at the asphalt edge of the bigger road it meets or crosses (it is cut into pieces there), so no asphalt
# lies on other asphalt; at a shared end (one road going on as the next) nothing is cut
RANK = {'hwy': 0, 'sl': 2, 'zila': 3, 'town': 4, 'village': 5}
items = []
for r in roads:
    P = [moved(p) for p in r['draw']] if r['kind'] == 'one' else [p[:] for p in r['draw']]
    if r['kind'] == 'one' and r['name'] == NAOGAON:
        for Q, sec, sh, tp, jn in nao_parts(P):
            items.append({'no': r['no'], 'name': r['name'], 'cls': cls_of(r), 'sec': sec, 'sh': sh, 'P': Q, 'L': seglen(Q), 'tp': tp, 'join': jn})
        continue
    sec, sh = section(r)
    items.append({'no': r['no'], 'name': r['name'], 'cls': cls_of(r), 'sec': sec, 'sh': sh, 'P': P, 'L': seglen(P)})
items.sort(key=lambda o: (RANK[o['cls']] - (1 if o['sec'][1] > 0 else 0), -o['sec'][0], -o['L']))
SG = collections.defaultdict(list)
for oi, o in enumerate(items):
    P = o['P']
    for k in range(len(P) - 1):
        (ax, az), (bx, bz) = P[k], P[k + 1]; m = o['sec'][0] + 1
        for cx in range(math.floor((min(ax, bx) - m) / 20), math.floor((max(ax, bx) + m) / 20) + 1):
            for cz in range(math.floor((min(az, bz) - m) / 20), math.floor((max(az, bz) + m) / 20) + 1): SG[(cx, cz)].append((oi, k))
def inside(p, rank):
    """p lies on the asphalt of a road ranked before `rank` (not at that road's own end)"""
    for oi, k in SG.get((math.floor(p[0] / 20), math.floor(p[1] / 20)), ()):
        if oi >= rank: continue
        o = items[oi]; P = o['P']
        (ax, az), (bx, bz) = P[k], P[k + 1]; dx, dz = bx - ax, bz - az; l2 = dx * dx + dz * dz or 1e-12
        u = ((p[0] - ax) * dx + (p[1] - az) * dz) / l2
        if (k == 0 and u <= 0.0) or (k == len(P) - 2 and u >= 1.0): continue
        u = min(1, max(0, u))
        if math.hypot(ax + dx * u - p[0], az + dz * u - p[1]) < o['sec'][0]: return True
    return False
out = []
ncut = 0
for oi, o in enumerate(items):
    P = o['P']
    # samples every <= 2 m, the cut points found by bisection
    pieces_, cur = [], []
    prev, prev_in = None, None
    for k in range(len(P) - 1):
        a, b = P[k], P[k + 1]
        near = False
        for cx in range(math.floor((min(a[0], b[0]) - 1) / 20), math.floor((max(a[0], b[0]) + 1) / 20) + 1):
            for cz in range(math.floor((min(a[1], b[1]) - 1) / 20), math.floor((max(a[1], b[1]) + 1) / 20) + 1):
                if any(o2 < oi for o2, _ in SG.get((cx, cz), ())): near = True; break
            if near: break
        if not near and prev is not None and not prev_in:
            # nothing bigger anywhere near this segment: no cut
            cur.append(b); prev, prev_in = b, False
            continue
        n = max(1, math.ceil(math.dist(a, b) / 2))
        for s_ in range(0 if k == 0 else 1, n + 1):
            t = s_ / n; q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
            qi = inside(q, oi)
            if prev is not None and qi != prev_in:
                lo, hi = prev, q
                for _ in range(10):
                    mq = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2]
                    if inside(mq, oi) == prev_in: lo = mq
                    else: hi = mq
                edge = hi if prev_in else lo
                if prev_in: cur = [edge]
                else: cur.append(edge); pieces_.append(cur); cur = []
            if not qi and (s_ == n or s_ == 0):
                if not cur or math.dist(cur[-1], q) > 0.01: cur.append(q)
            prev, prev_in = q, qi
    if cur: pieces_.append(cur)
    pieces_ = [Q for Q in pieces_ if len(Q) >= 2 and seglen(Q) >= 3]
    if len(pieces_) != 1 or len(pieces_[0]) != len(P): ncut += 1
    if not pieces_: continue
    j0, j1 = o.get('join', (False, False))  # a split of the Naogaon road: not a road end
    nat = [(math.dist(Q[0], P[0]) < 0.01 and not j0, math.dist(Q[-1], P[-1]) < 0.01 and not j1) for Q in pieces_]
    row = {'no': o['no'], 'name': o['name'], 'cls': o['cls'], 'sec': o['sec'], 'sh': o['sh'], 'Q': pieces_, 'nat': nat,
           'p': [[v for p in Q for v in (round(p[0], 2), round(p[1], 2))] for Q in pieces_]}
    if o.get('tp'):
        # a widening: the half width from tp[0] at the first point to tp[1] at the last (one piece only: it is never cut)
        row['tp'] = list(o['tp']) if len(pieces_) == 1 and len(pieces_[0]) == len(P) else None
        if row['tp'] is None: del row['tp']; row['sec'] = [min(o['tp'])] + o['sec'][1:]
    out.append(row)
out.sort(key=lambda o: o['no'])
print('roads cut at the edge of a bigger road', ncut)

# JUNCTION PADS: where road ends meet with no through road (Satmatha: seven roads end round one place, a bend where a road changes its
# name ...), one asphalt polygon fills the junction: the hull of the arm mouths (+ 3 m into every arm)
E = []  # (point, outward direction, half width)
for o in out:
    for Q, (n0, n1) in zip(o['Q'], o['nat']):
        for natural, a, b in ((n0, Q[0], Q[1]), (n1, Q[-1], Q[-2])):
            if not natural: continue
            dx, dz = a[0] - b[0], a[1] - b[1]; l = math.hypot(dx, dz) or 1
            E.append((a, (dx / l, dz / l), o['sec'][0]))
# a straight continuation (one road going on as the next) is no junction
drop = set()
EG2 = collections.defaultdict(list)
for i, (a, _, _) in enumerate(E): EG2[(math.floor(a[0] / 2), math.floor(a[1] / 2))].append(i)
for i, (a, t, _) in enumerate(E):
    for a2 in (-1, 0, 1):
        for b2 in (-1, 0, 1):
            for j in EG2.get((math.floor(a[0] / 2) + a2, math.floor(a[1] / 2) + b2), ()):
                if j <= i: continue
                b, u, _ = E[j]
                if math.dist(a, b) < 1.5 and t[0] * u[0] + t[1] * u[1] < -0.9: drop.add(i); drop.add(j)
EE = [e for i, e in enumerate(E) if i not in drop]
EGr = collections.defaultdict(list)
for i, (a, _, _) in enumerate(EE): EGr[(math.floor(a[0] / 30), math.floor(a[1] / 30))].append(i)
par = list(range(len(EE)))
def find(i):
    while par[i] != i: par[i] = par[par[i]]; i = par[i]
    return i
for i, (a, _, _) in enumerate(EE):
    for a2 in (-1, 0, 1):
        for b2 in (-1, 0, 1):
            for j in EGr.get((math.floor(a[0] / 30) + a2, math.floor(a[1] / 30) + b2), ()):
                if j > i and math.dist(a, EE[j][0]) < 30: par[find(i)] = find(j)
groups = collections.defaultdict(list)
for i in range(len(EE)): groups[find(i)].append(i)
def hull(pts):
    pts = sorted(set((round(x, 2), round(z, 2)) for x, z in pts))
    if len(pts) < 3: return pts
    def cross(o, a, b): return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0: lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(up) >= 2 and cross(up[-2], up[-1], p) <= 0: up.pop()
        up.append(p)
    return lo[:-1] + up[:-1]
pads = []
SAT_ARMS = []  # the arm ends of the Satmatha junction (the roundabout links them, 6b)
for g in groups.values():
    if len(g) < 2: continue
    pts = [EE[i][0] for i in g]
    cx, cz = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
    if max(math.dist(p, q) for p in pts for q in pts) > 70 and math.dist((cx, cz), SATMATHA) > 30: continue
    # every arm must point at the junction (two dead ends side by side are no junction)
    if any(math.dist(EE[i][0], (cx, cz)) > 3 and ((cx - EE[i][0][0]) * EE[i][1][0] + (cz - EE[i][0][1]) * EE[i][1][1]) / math.dist(EE[i][0], (cx, cz)) < 0.5 for i in g): continue
    H = []
    sat = math.dist((cx, cz), SATMATHA) < 30
    for i in g:
        (x, z), (tx, tz), hw = EE[i]
        for back in (0.0, 3.0):
            for sd in (1, -1): H.append((x - tx * back - tz * hw * sd, z - tz * back + tx * hw * sd))
        if sat:
            # SATMATHA: one big open junction (about 65 m across on Roktim's satellite image), every arm flares into it
            for sd in (1, -1): H.append((x + tx * 8 - tz * (hw + 6) * sd, z + tz * 8 + tx * (hw + 6) * sd))
            for sd in (1, -1): H.append((x - tx * 10 - tz * (hw + 3) * sd, z - tz * 10 + tx * (hw + 3) * sd))
    H = hull(H)
    if len(H) < 3: continue
    G = []
    for x, z in H:
        d = math.hypot(x - cx, z - cz) or 1
        G.append((x + (x - cx) / d * 1.2, z + (z - cz) / d * 1.2))
    if sat: SAT_ARMS.extend(EE[i] for i in g)
    pads.append({'x': round(cx, 2), 'z': round(cz, 2), 'o': [v for p in H for v in (round(p[0], 2), round(p[1], 2))], 'g': [v for p in G for v in (round(p[0], 2), round(p[1], 2))], 'n': len(g)})
print('junction pads', len(pads), 'arms', collections.Counter(p['n'] for p in pads))
for o in out: del o['Q'], o['nat']
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w') as fo:
    fo.write('// GENERATED by tools/make_bogura_roads.py from the OSM road tiles: do not edit by hand (corrections: tools/bogura_road_edits.json, then run the tool).\n')
    fo.write('// Our Bogura REAL ROADS (every OSM road): no = road number, cls = hwy / sl (service lane) / zila (also upazila) / town / village, sec = [halfWidth, medianHalf, laneW, shyOuter, lanesPerDir] (m),\n')
    fo.write('// p = the drawn pieces (centre lines x0, z0, x1, z1 ..., smoothed to the design radius of the class): the road stops at the asphalt edge of every bigger road it meets or crosses.\n')
    fo.write("export interface BoguraRoad { no: string; name: string | null; cls: 'hwy' | 'sl' | 'zila' | 'town' | 'village'; sec: [number, number, number, number, number]; sh: number; p: number[][]; /** a widening: half width at the first point, at the last */ tp?: [number, number] }\n")
    # one JSON string (an array literal of 12 000 roads is too much for the TypeScript checker)
    fo.write('export const BOGURA_ROADS: BoguraRoad[] = JSON.parse(' + json.dumps('[\n' + ',\n'.join(json.dumps(o, separators=(',', ':'), ensure_ascii=False) for o in out) + '\n]', ensure_ascii=False) + ');\n')
    fo.write('// junction pads where road ends meet with no through road: centre, asphalt outline o, gravel outline g (x, z pairs, counter-clockwise), arms n\n')
    fo.write('export interface BoguraPad { x: number; z: number; o: number[]; g: number[]; n: number }\n')
    fo.write('export const BOGURA_PADS: BoguraPad[] = JSON.parse(' + json.dumps('[' + ','.join(json.dumps(o, separators=(',', ':')) for o in pads) + ']') + ');\n')
print('wrote', OUT, os.path.getsize(OUT) // 1024, 'KB,', len(out), 'roads,', round(sum(seglen(list(zip(q[::2], q[1::2]))) for o in out for q in o['p']) / 1000), 'km')

# ---------------------------------------------------------------- 6b. tiles: the converted pieces are replaced by the smooth lines
def pieces(P, maxlen=600.0):
    res, cur, acc = [], [P[0]], 0.0
    for a, b in zip(P, P[1:]):
        d = math.dist(a, b)
        if acc + d > maxlen and len(cur) > 1: res.append(cur); cur = [a]; acc = 0.0
        cur.append(b); acc += d
    if len(cur) > 1: res.append(cur)
    return res
newlines = []
for r in roads:
    rec = {'c': r['c'], 'm': r['m'], 'r': 1}
    if r['h'] is not None and r['h'] >= 0: rec['h'] = r['h']
    if r.get('w'): rec['w'] = r['w']
    if r.get('x'): rec['x'] = r['x']
    # the width of the EVCity ribbon (so the ground, the trees and the old layer's props agree with it); a carriageway: 7.3 m
    # k = the outer edge of the drawn ribbon (asphalt + gravel) from this line: RoadLift keeps the ground flat that far (+ a little)
    sec, sh = section(r)
    if r['kind'] == 'div':
        rec['w'] = (SEC_CITY if r['name'] in CITY else SEC_HWY)[2]; rec['k'] = round(sec[0] + sh - c_axis(r['name']), 2)
        rec['a'] = round(sec[0] - c_axis(r['name']), 2)  # the asphalt edge from this line (footpaths start there)
        rec['dv'] = 1  # a carriageway of a divided road (RoadLift: flat over the gap to the service lane)
    else:
        rec['w'] = round(2 * sec[0], 2); rec['k'] = round(sec[0] + sh, 2); rec['a'] = sec[0]
    if r['kind'] == 'div':
        for L in r['cw']: newlines.append((rec, r['name'], L))
    elif r['name'] == NAOGAON:
        for Q, sec, sh, tp, _ in nao_parts([moved(p) for p in r['draw']]):
            rec2 = dict(rec); rec2['w'] = round(2 * sec[0], 2); rec2['k'] = round(sec[0] + sh, 2); rec2['a'] = round(max(tp) if tp else sec[0], 2)
            newlines.append((rec2, r['name'], Q))
    else: newlines.append((rec, r['name'], [moved(p) for p in r['draw']]))
# SATMATHA ROUNDABOUT (Roktim: every road joins the junction, traffic goes round the island): a ring road round the island and a link from
# every arm end to it. Tile lines only (the asphalt is the junction pad): AI cars (OsmRoute) follow them from one road to the next.
SAT_R = 11.5
ring = [[SATMATHA[0] + SAT_R * math.cos(a * math.pi / 24), SATMATHA[1] + SAT_R * math.sin(a * math.pi / 24)] for a in range(49)]
sat_rec = {'c': 1, 'm': 0, 'r': 1, 'h': 5, 'w': 7.0, 'k': 0.5, 'a': 3.5}
ends = []  # every road line end (carriageways too) inside the junction
for _, _, P in newlines:
    for e in (P[0], P[-1]):
        if SAT_R + 0.5 < math.dist(e, SATMATHA) < 30: ends.append(e)
newlines.append((sat_rec, 'Satmatha', ring))
for x, z in ends:
    k = min(range(48), key=lambda k: math.dist(ring[k], (x, z)))
    newlines.append((sat_rec, 'Satmatha', [[x, z], ring[k][:]]))
print('Satmatha roundabout: ring + links', len(ends))
conv = set(i for ch in chains for i in ch)
tiles = {}
def tile_of(P):
    mx, mz = (P[0][0] + P[-1][0]) / 2, (P[0][1] + P[-1][1]) / 2
    return math.floor(mx / TILE), math.floor(mz / TILE)
def put(T, rec, name, P):
    rec = dict(rec)
    if 'n' in rec: del rec['n']
    if name:
        if name not in T['nm']: T['nm'][name] = len(T['names']); T['names'].append(name)
        rec['n'] = T['nm'][name]
    R = [(round(x, 1), round(z, 1)) for x, z in P]
    flat = [R[0][0], R[0][1]]
    for a, b in zip(R, R[1:]): flat += [round(b[0] - a[0], 1), round(b[1] - a[1], 1)]
    rec['p'] = flat
    T['lines'].append(rec)
nmoved = 0
dirty = set()  # tiles that change (the others are copied byte for byte)
for i in conv: dirty.add(tuple(map(int, lines[i]['tile'][2:-5].split('_'))))
for i, l in enumerate(lines):
    if i in conv: continue
    P = [moved(p) for p in l['pts']]
    if any(p is not q for p, q in zip(P, l['pts'])): nmoved += 1; dirty.add(tuple(map(int, l['tile'][2:-5].split('_'))))
    T = tiles.setdefault(tuple(map(int, l['tile'][2:-5].split('_'))), {'names': [], 'nm': {}, 'lines': []})
    put(T, l['raw'], l['name'], P)
for rec, name, P in newlines:
    for Q in pieces(P):
        T = tiles.setdefault(tile_of(Q), {'names': [], 'nm': {}, 'lines': []})
        put(T, rec, name, Q); dirty.add(tile_of(Q))
print('side lines moved with a carriageway', nmoved)
os.makedirs(OUTT, exist_ok=True)
for f in glob.glob(OUTT + '/t_*.json'): os.remove(f)
import shutil
for (i, j), T in tiles.items():
    fn = f't_{i}_{j}.json'
    if (i, j) not in dirty and os.path.exists(IN + '/' + fn): shutil.copy(IN + '/' + fn, OUTT + '/' + fn); continue
    json.dump({'names': T['names'], 'lines': T['lines']}, open(f'{OUTT}/{fn}', 'w'), separators=(',', ':'))
print('tiles changed', len(dirty))
index['tiles'] = sorted(f'{i}_{j}' for i, j in tiles)
json.dump(index, open(OUTT + '/index.json', 'w'), separators=(',', ':'))
print('tiles', len(tiles))
