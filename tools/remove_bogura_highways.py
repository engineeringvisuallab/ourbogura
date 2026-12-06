"""Our Bogura: REMOVE every highway (Roktim 2026-12-06: "sob gula highway remove koro. highway gula ami dibo", Naogaon and Natore roads too).
Removed: tile lines of class 0 (Primary Route: highways, bypasses, bridges of them, flyover pieces), service lanes (x = 2 / 3) in public/data/osm-roads/t_*.json,
and the 'hwy' / 'sl' roads of src/bogura/roads/BoguraRoadData.ts. KEPT: the city divided roads (CITY_ROADS: Sherpur / Rangpur / College / Shantahar Road).
The new highways come from KMZ centre lines: python3 tools/make_bogura_highway_kmz.py   (run this tool first, then that one).
Usage (project root): python3 tools/remove_bogura_highways.py   (safe to run twice)"""
import glob, json, os, re
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CITY = {'Sherpur Road', 'Rangpur Road', 'College Road', 'Shantahar Road'}
nt = nl = 0
for f in sorted(glob.glob(ROOT + '/public/data/osm-roads/t_*.json')):
    d = json.load(open(f)); keep = []
    for L in d['lines']:
        nm = d['names'][L['n']] if 'n' in L else None
        hw = (L['c'] == 0 and nm not in CITY) or L.get('x') in (2, 3) or 'f' in L
        if hw: nl += 1
        else: keep.append(L)
    if len(keep) != len(d['lines']):
        d['lines'] = keep; json.dump(d, open(f, 'w'), separators=(',', ':')); nt += 1
print('tiles changed', nt, 'lines removed', nl)
fn = ROOT + '/src/bogura/roads/BoguraRoadData.ts'
s = open(fn, encoding='utf-8').read()
m = re.search(r'(export const BOGURA_ROADS: BoguraRoad\[\] = JSON\.parse\()(".*?")(\);\n)', s, re.S)
roads = json.loads(json.loads(m.group(2)))
keep = [r for r in roads if not (r['cls'] == 'sl' or (r['cls'] == 'hwy' and r['name'] not in CITY))]
print('roads', len(roads), '->', len(keep))
body = '[\n' + ',\n'.join(json.dumps(o, separators=(',', ':'), ensure_ascii=False) for o in keep) + '\n]'
s = s[:m.start(2)] + json.dumps(body, ensure_ascii=False) + s[m.end(2):]
open(fn, 'w', encoding='utf-8').write(s)
