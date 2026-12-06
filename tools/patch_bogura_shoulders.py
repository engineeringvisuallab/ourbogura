"""Gravel shoulder of the real roads (Roktim 2026-12-06): 3 m beside a highway / zila / town road, 1.25 m beside a village road, then the
embankment slope. One-off patch of the CONVERTED data (make_bogura_roads.py refuses an already converted input, and the original OSM files
are not in the repo): the tiles (k = ribbon edge = a + shoulder) and src/bogura/roads/BoguraRoadData.ts (sh). make_bogura_roads.py has the
same numbers now (SHOULDER, SEC_*), so a later full run gives the same result. Service lanes (x 2 / 3): 2 m (Roktim 2026-12-06, after the highway's 3 m).
Usage: python3 tools/patch_bogura_shoulders.py   (from the project root; safe to run twice)"""
import glob, json, os, re
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIG, VILLAGE, SL = 3.0, 1.25, 2.0

def new_sh(L, old):
    if L.get('x') in (2, 3): return SL               # service lane / side road moved onto it: 2 m after the lane (Roktim 2026-12-06)
    if old < 0: return None                          # Satmatha ring and links (k < a)
    c = L['c']
    if c in (0, 1): return BIG                       # highway, zila / upazila
    if c == 2: return VILLAGE if old in (0.4, VILLAGE) else BIG  # village road (0.4, or already patched) / town street (0.5, or already patched)
    return None

nt = nl = 0
for f in sorted(glob.glob(ROOT + '/public/data/osm-roads/t_*.json')):
    d = json.load(open(f)); dirty = False
    for L in d['lines']:
        if L.get('r') != 1 or 'k' not in L or 'a' not in L: continue
        sh = new_sh(L, round(L['k'] - L['a'], 2))
        if sh is None: continue
        k = round(L['a'] + sh, 2)
        if k != L['k']: L['k'] = k; dirty = True; nl += 1
    if dirty:
        json.dump(d, open(f, 'w'), separators=(',', ':')); nt += 1
print('tiles changed', nt, 'lines', nl)

fn = ROOT + '/src/bogura/roads/BoguraRoadData.ts'
s = open(fn, encoding='utf-8').read()
m = re.search(r'(export const BOGURA_ROADS: BoguraRoad\[\] = JSON\.parse\()(".*?")(\);\n)', s, re.S)
roads = json.loads(json.loads(m.group(2)))
SH = {'hwy': BIG, 'zila': BIG, 'town': BIG, 'village': VILLAGE, 'sl': SL}
n = 0
for r in roads:
    if r['cls'] in SH and r['sh'] != SH[r['cls']]: r['sh'] = SH[r['cls']]; n += 1
body = '[\n' + ',\n'.join(json.dumps(o, separators=(',', ':'), ensure_ascii=False) for o in roads) + '\n]'
s = s[:m.start(2)] + json.dumps(body, ensure_ascii=False) + s[m.end(2):]
open(fn, 'w', encoding='utf-8').write(s)
print('BoguraRoadData roads changed', n, 'of', len(roads))
