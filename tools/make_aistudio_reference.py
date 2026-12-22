#!/usr/bin/env python3
"""
Game road data -> reference files for AI Studio.
  python3 tools/make_aistudio_reference.py <project> MAP.png px1,py1,lat1,lon1 px2,py2,lat2,lon2 <out dir>
Output: MAP_REF.png (game roads drawn on MAP.png, with ids) and REFERENCE.txt (the same roads in 0..1000 image coordinates).
px, py = pixel of the pin tip in MAP.png.  pip install numpy pillow pyproj
"""
import glob, json, math, os, re, sys
import pyproj
from PIL import Image, ImageDraw

E0, N0 = 739786.0, 2750212.0
Image.MAX_IMAGE_PIXELS = None


def pairs(p):
    return [(p[i], p[i + 1]) for i in range(0, len(p) - 1, 2)]


def game_roads(root):
    """(source, name, width m or None, points in game metres)"""
    s = open(os.path.join(root, 'src/bogura/roads/BoguraRoadData.ts'), encoding='utf-8').read()
    real = json.loads(json.loads(re.search(r'BOGURA_ROADS: BoguraRoad\[\] = JSON\.parse\((".*?")\);', s, re.S).group(1)))
    for r in real:
        for p in r['p']:
            yield r['cls'], (r['no'] + ' ' + (r['name'] or '')).strip(), None, pairs(p)
    s = open(os.path.join(root, 'src/bogura/land/LandData.ts'), encoding='utf-8').read()
    for patch in json.loads(re.search(r'LAND_PATCHES: LandPatchData\[\] = (\[.*\]);', s).group(1)):
        for r in patch['roads']:
            yield 'local ' + r['surf'], '', r['w'], pairs(r['p'])
    for f in glob.glob(os.path.join(root, 'public/data/osm-roads/t_*.json')):
        d = json.load(open(f, encoding='utf-8'))
        for L in d['lines']:
            if L.get('r'):
                continue  # numbered roads: already taken from BoguraRoadData
            p = L['p']
            pts = [(p[0], p[1])]
            for dx, dz in pairs(p[2:]):
                pts.append((pts[-1][0] + dx, pts[-1][1] + dz))
            n = L.get('n', -1)
            yield 'osm', d['names'][n] if 0 <= n < len(d['names']) else '', L.get('w'), pts


def main():
    root, img_path, a, b, out = sys.argv[1:6]
    img = Image.open(img_path).convert('RGB')
    W, H = img.size
    tr = pyproj.Transformer.from_crs(4326, 32645, always_xy=True)
    pins = []
    for arg in (a, b):
        px, py, lat, lon = map(float, arg.split(','))
        e, n = tr.transform(lon, lat)
        pins.append((complex(px, py), complex(e - E0, N0 - n)))
    (i1, g1), (i2, g2) = pins
    k = (i2 - i1) / (g2 - g1)  # game metres -> image px (rotation + scale)
    to_px = lambda x, z: i1 + k * (complex(x, z) - g1)

    def crosses(p, q):
        """segment p-q touches the image"""
        t0, t1 = 0.0, 1.0
        for start, d, hi in ((p.real, q.real - p.real, W), (p.imag, q.imag - p.imag, H)):
            if d == 0:
                if not 0 <= start <= hi:
                    return False
                continue
            u, v = sorted(((0 - start) / d, (hi - start) / d))
            t0, t1 = max(t0, u), min(t1, v)
        return t0 <= t1

    draw = ImageDraw.Draw(img)
    rows = []
    for src, name, width, pts in game_roads(root):
        px = [to_px(x, z) for x, z in pts]
        keep = set()
        for i in range(len(px) - 1):
            if crosses(px[i], px[i + 1]):
                keep.update((i, i + 1))
        if not keep:
            continue
        rid = 'RD%d' % (len(rows) + 1)
        line = [px[i] for i in sorted(keep)]
        draw.line([(c.real, c.imag) for c in line], fill=(255, 0, 255), width=max(2, W // 800))
        mid = px[sorted(keep)[len(keep) // 2]]
        draw.text((min(max(mid.real, 0), W - 30), min(max(mid.imag, 0), H - 15)), rid, fill=(255, 255, 0))
        xy = [[round(c.real / W * 1000), round(c.imag / H * 1000)] for c in line]
        rows.append({'id': rid, 'type': src, 'name': name, 'widthM': width, 'points': xy})

    os.makedirs(out, exist_ok=True)
    img.save(os.path.join(out, 'MAP_REF.png'))
    with open(os.path.join(out, 'REFERENCE.txt'), 'w', encoding='utf-8') as f:
        f.write('# Roads already in the game. Coordinates: MAP.png, 0..1000, origin top-left. Points outside 0..1000 are beyond the image.\n')
        f.write('# Scale: image width = %.0f m, height = %.0f m\n' % (W / abs(k), H / abs(k)))
        f.write(''.join(json.dumps(r, ensure_ascii=False) + '\n' for r in rows))
    print('%d roads, image %.0f x %.0f m' % (len(rows), W / abs(k), H / abs(k)))


main()
