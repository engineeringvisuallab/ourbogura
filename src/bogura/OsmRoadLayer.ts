import * as THREE from 'three';
import { AREAS } from './areas/BoguraAreas';
import { OSM_TILE, loadTile, setOsmBase, type OsmLine, type OsmTile } from './OsmRoads';
import { ensureRoadLift } from './RoadLift';

/**
 * OUR BOGURA light road layer (main thread): the OSM roads of the district as flat ribbons draped on the ground, one merged mesh per 5 km tile,
 * built for the tiles near the camera (one tile per frame) and dropped when far. Colour by class (asphalt, worn village road, earth track,
 * footpath), white edge lines on the main roads, a dashed centre line on the 2-lane ones. The ground is not cut: the roads are provisional
 * (Roktim corrects them later), so this is a visual layer. Inside a real area (AreaData) the area draws its own surface.
 */
const SHOW = 3200;
const DROP = 4600;
const STEP = 8;
const LIFT = 0.09;

const col = (hex: number): THREE.Color => new THREE.Color(hex);
/** By highway index (index.json): motorway, trunk, primary, secondary, tertiary, unclassified, residential, living, service, road, track, path, footway, cycleway, steps, pedestrian, bridleway, construction */
const HW_COL = [0x3f4043, 0x434447, 0x47484b, 0x4e4f51, 0x58585a, 0x6a6760, 0x6e6b64, 0x75716a, 0x77736b, 0x6e6b64, 0x8f7a5c, 0x9a8668, 0xa89f90, 0x8f8a80, 0xa09a90, 0xb0aaa0, 0x94805f, 0x8a7a64].map(col);
const CLASS_COL = [0x45464a, 0x515254, 0x6e6b64, 0x9a8668].map(col);
const WHITE = col(0xeeeee6);
const YELLOW = col(0xe2b81e);
const SHOULDER = col(0x8b7b62);
const BFS_BED = col(0xffffff);
const BFS_EDGE = col(0xb88a78);
const BFS_EARTH = col(0x9a8a72);
const RCC = col(0xb4b1a9);
const EARTH = col(0x8a7558);

function noiseTexture(): THREE.CanvasTexture {
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, N, N);
  let seed = 5;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 12000; i++) {
    const v = 200 + Math.floor(rnd() * 55);
    g.fillStyle = `rgba(${v},${v},${v},0.6)`;
    g.fillRect(rnd() * N, rnd() * N, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  for (let i = 0; i < 30; i++) {
    g.fillStyle = `rgba(150,150,150,${0.05 + rnd() * 0.06})`;
    g.beginPath();
    g.arc(rnd() * N, rnd() * N, 4 + rnd() * 18, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * BRICK FLAT SOLING (BFS, the LGED village road): first-class bricks laid flat across the road, half-brick stagger, sand in the joints.
 * 256 px = 1 m; a brick + joint = 25 x 12.5 cm (4 across, 8 rows per metre). Faded red-brown, some darker over-burnt (jhama) bricks, mud and wear.
 */
function brickTexture(): THREE.CanvasTexture {
  const N = 512; // 2 m x 2 m
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  let seed = 11;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.fillStyle = '#a89a86'; // sand joints
  g.fillRect(0, 0, N, N);
  const bw = 64, bh = 32; // px
  for (let row = 0; row < N / bh; row++) {
    const off = row % 2 ? bw / 2 : 0;
    for (let k = -1; k < N / bw + 1; k++) {
      const x = k * bw + off;
      const jhama = rnd() < 0.12;
      const r = jhama ? 92 + rnd() * 20 : 150 + rnd() * 35, gg = jhama ? 60 + rnd() * 14 : 82 + rnd() * 25, b = jhama ? 52 + rnd() * 12 : 62 + rnd() * 18;
      const fade = 0.15 + rnd() * 0.2; // dust
      g.fillStyle = `rgb(${r * (1 - fade) + 170 * fade | 0},${gg * (1 - fade) + 155 * fade | 0},${b * (1 - fade) + 135 * fade | 0})`;
      const ins = 2 + rnd() * 1.5;
      g.fillRect(x + ins, row * bh + ins, bw - ins * 2, bh - ins * 2);
      // chipped corners / worn spots
      for (let w = 0; w < 4; w++) {
        g.fillStyle = `rgba(${rnd() < 0.5 ? '60,40,30' : '200,180,160'},${0.08 + rnd() * 0.12})`;
        g.fillRect(x + ins + rnd() * (bw - 10), row * bh + ins + rnd() * (bh - 8), 2 + rnd() * 8, 2 + rnd() * 5);
      }
    }
  }
  // mud and tyre wear (two darker bands where the wheels run: the texture is 2 m wide, u 0..2 -> the left half of a 3.66 m road)
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(120,100,80,${0.05 + rnd() * 0.08})`;
    g.beginPath();
    g.ellipse(rnd() * N, rnd() * N, 10 + rnd() * 40, 6 + rnd() * 20, rnd() * 3, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

class Builder {
  p: number[] = [];
  c: number[] = [];
  uv: number[] = [];
  i: number[] = [];
  /** A ribbon along pts (x, y, z triplets) with half width hw at lateral offset off (+ = left). */
  ribbon(pts: number[], hw: number, off: number, color: THREE.Color, dy: number, dash = 0, alongUv = 0): void {
    const n = pts.length / 3;
    if (n < 2) return;
    let along = 0;
    let prevL = -1, prevR = -1;
    for (let k = 0; k < n; k++) {
      const x = pts[k * 3], y = pts[k * 3 + 1] + dy, z = pts[k * 3 + 2];
      const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
      let tx = pts[b * 3] - pts[a * 3], tz = pts[b * 3 + 2] - pts[a * 3 + 2];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl; tz /= tl;
      const nx = -tz, nz = tx;
      if (k > 0) along += Math.hypot(x - pts[k * 3 - 3], z - pts[k * 3 - 1]);
      const cx = x + nx * off, cz = z + nz * off;
      const L = this.p.length / 3;
      this.p.push(cx + nx * hw, y, cz + nz * hw, cx - nx * hw, y, cz - nz * hw);
      this.c.push(color.r, color.g, color.b, color.r, color.g, color.b);
      if (alongUv > 0) this.uv.push((off + hw) / alongUv, along / alongUv, (off - hw) / alongUv, along / alongUv); // metres across / along the road (brick courses)
      else this.uv.push((cx + nx * hw) / 6, (cz + nz * hw) / 6, (cx - nx * hw) / 6, (cz - nz * hw) / 6);
      if (prevL >= 0) {
        const draw = dash <= 0 || Math.floor(along / dash) % 2 === 0;
        if (draw) this.i.push(prevL, L, prevR, prevR, L, L + 1);
      }
      prevL = L; prevR = L + 1;
    }
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    const nrm = new Float32Array(this.p.length);
    for (let k = 1; k < nrm.length; k += 3) nrm[k] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}

/** Splits a line where it enters a real area (the area draws its own plaza). */
function outsideAreas(p: Float64Array): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  const inside = (x: number, z: number): boolean => {
    for (const a of AREAS) if (Math.hypot(x - a.cx, z - a.cz) < a.radius - 1) return true;
    return false;
  };
  for (let k = 0; k < p.length; k += 2) {
    const x = p[k], z = p[k + 1];
    if (inside(x, z)) {
      if (cur.length) {
        // end on the circle
        if (k >= 2) cur.push(...edgePoint(p[k - 2], p[k - 1], x, z));
        if (cur.length >= 4) out.push(cur);
        cur = [];
      }
    } else {
      if (!cur.length && k >= 2 && inside(p[k - 2], p[k - 1])) cur.push(...edgePoint(x, z, p[k - 2], p[k - 1]));
      cur.push(x, z);
    }
  }
  if (cur.length >= 4) out.push(cur);
  return out;
}

/** The point between an outside point (ox, oz) and an inside one where the line crosses an area circle (bisection). */
function edgePoint(ox: number, oz: number, ix: number, iz: number): [number, number] {
  let a = 0, b = 1;
  for (let k = 0; k < 20; k++) {
    const m = (a + b) / 2;
    const x = ox + (ix - ox) * m, z = oz + (iz - oz) * m;
    let ins = false;
    for (const A of AREAS) if (Math.hypot(x - A.cx, z - A.cz) < A.radius - 1) ins = true;
    if (ins) b = m; else a = m;
  }
  return [ox + (ix - ox) * a, oz + (iz - oz) * a];
}

interface TileMesh { key: string; mesh: THREE.Mesh | null; cx: number; cz: number }

export class OsmRoadLayer {
  readonly group = new THREE.Group();
  private readonly mat: THREE.MeshLambertMaterial;
  /** brick flat soling (local village roads) */
  private readonly brickMat: THREE.MeshLambertMaterial;
  private readonly tiles = new Map<string, TileMesh>();
  private readonly queue: OsmTile[] = [];
  private readonly wanted = new Set<string>();

  constructor(private readonly root: THREE.Object3D, private readonly ground: (x: number, z: number) => number) {
    this.group.name = 'bogura-osm-roads';
    root.add(this.group);
    setOsmBase(new URL(`${import.meta.env.BASE_URL}data/osm-roads/`, location.href).href);
    this.mat = new THREE.MeshLambertMaterial({ vertexColors: true, map: noiseTexture(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    this.brickMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: brickTexture(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  }

  /** Camera position (absolute world x, z). */
  update(x: number, z: number): void {
    const ti = Math.floor(x / OSM_TILE), tj = Math.floor(z / OSM_TILE);
    for (let i = ti - 1; i <= ti + 1; i++) for (let j = tj - 1; j <= tj + 1; j++) {
      const key = `${i}_${j}`;
      const d = this.boxDist(i, j, x, z);
      if (d > SHOW || this.tiles.has(key) || this.wanted.has(key)) continue;
      this.wanted.add(key);
      // the ribbons lie on the raised roads: the tile's lift raster first (RoadLift.ts)
      void ensureRoadLift(i * OSM_TILE + 1, j * OSM_TILE + 1, (i + 1) * OSM_TILE - 1, (j + 1) * OSM_TILE - 1).then(() => loadTile(i, j)).then((t) => {
        if (t) this.queue.push(t);
        else this.tiles.set(key, { key, mesh: null, cx: i, cz: j });
      });
    }
    // build one tile per frame
    const t = this.queue.shift();
    if (t) {
      const key = `${t.i}_${t.j}`;
      if (this.boxDist(t.i, t.j, x, z) <= DROP) {
        const mesh = this.build(t);
        this.group.add(mesh);
        this.tiles.set(key, { key, mesh, cx: t.i, cz: t.j });
      } else this.wanted.delete(key);
    }
    // drop far tiles
    for (const [key, tm] of this.tiles) {
      if (this.boxDist(tm.cx, tm.cz, x, z) <= DROP) continue;
      if (tm.mesh) {
        this.group.remove(tm.mesh);
        tm.mesh.geometry.dispose();
        for (const ch of tm.mesh.children) (ch as THREE.Mesh).geometry?.dispose();
      }
      this.tiles.delete(key);
      this.wanted.delete(key);
    }
  }

  private boxDist(i: number, j: number, x: number, z: number): number {
    const x0 = i * OSM_TILE, z0 = j * OSM_TILE;
    const dx = Math.max(x0 - x, 0, x - (x0 + OSM_TILE)), dz = Math.max(z0 - z, 0, z - (z0 + OSM_TILE));
    return Math.hypot(dx, dz);
  }

  private build(t: OsmTile): THREE.Mesh {
    const b = new Builder();
    const bb = new Builder();
    // draw order: small roads first, main roads on top (same height, later = drawn over by polygon order within one mesh)
    const lines = [...t.lines].sort((a, c) => c.c - a.c);
    for (const L of lines) for (const part of outsideAreas(L.p)) this.line(b, L, part, bb);
    const mesh = new THREE.Mesh(b.geometry(), this.mat);
    if (bb.i.length) {
      const bm = new THREE.Mesh(bb.geometry(), this.brickMat);
      bm.name = 'bfs-roads';
      bm.receiveShadow = true;
      bm.matrixAutoUpdate = false;
      mesh.add(bm);
    }
    mesh.name = `osm-roads-${t.i}_${t.j}`;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }

  private line(b: Builder, L: OsmLine, p: number[], bb: Builder): void {
    // resample every STEP m, drape on the ground
    const pts: number[] = [];
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / STEP));
      for (let s = 0; s < n; s++) {
        const u = s / n;
        const x = ax + (bx - ax) * u, z = az + (bz - az) * u;
        pts.push(x, 0, z);
      }
    }
    pts.push(p[p.length - 2], 0, p[p.length - 1]);
    const n = pts.length / 3;
    for (let k = 0; k < n; k++) pts[k * 3 + 1] = this.ground(pts[k * 3], pts[k * 3 + 2]) + LIFT;
    if (L.bridge && n > 2) {
      // a bridge stays at its ends' level over the dip (river)
      const y0 = pts[1], y1 = pts[(n - 1) * 3 + 1];
      for (let k = 0; k < n; k++) pts[k * 3 + 1] = Math.max(pts[k * 3 + 1], y0 + ((y1 - y0) * k) / (n - 1));
    }
    const hw = L.w / 2;
    if (L.surf === 'rcc' || L.surf === 'earth') {
      // hand-drawn concrete (RCC) or earth (kacha) road
      b.ribbon(pts, hw + 0.6, 0, SHOULDER, -0.012);
      b.ribbon(pts, hw, 0, L.surf === 'rcc' ? RCC : EARTH, 0.02);
      return;
    }
    if (L.surf === 'bfs' || L.surf === 'hbb') {
      // BRICK FLAT SOLING: earth shoulders (the road sits on a low village embankment), the brick bed, a brick-on-edge course along both edges
      const dyb = 0.02;
      b.ribbon(pts, hw + 0.9, 0, BFS_EARTH, dyb - 0.03);
      bb.ribbon(pts, hw - 0.12, 0, BFS_BED, dyb, 0, 2);
      bb.ribbon(pts, 0.06, hw - 0.06, BFS_EDGE, dyb + 0.004, 0, 2);
      bb.ribbon(pts, 0.06, -(hw - 0.06), BFS_EDGE, dyb + 0.004, 0, 2);
      return;
    }
    const color = L.h >= 0 ? HW_COL[L.h] ?? CLASS_COL[L.c] : CLASS_COL[L.c];
    // shoulders (earth) on the asphalt roads
    // a bigger road lies a little higher, so crossings do not flicker
    const dy = (3 - L.c) * 0.012;
    if (L.c <= 2 && L.w >= 4) b.ribbon(pts, hw + 0.7, 0, SHOULDER, -0.012);
    b.ribbon(pts, hw, 0, color, dy);
    if (L.c === 0 || (L.c === 1 && L.w >= 6)) {
      b.ribbon(pts, 0.08, hw - 0.35, WHITE, dy + 0.015);
      b.ribbon(pts, 0.08, -(hw - 0.35), WHITE, dy + 0.015);
    }
    if (L.c <= 1 && L.w >= 5.5 && L.h !== 1) b.ribbon(pts, 0.07, 0, L.c === 0 ? YELLOW : WHITE, dy + 0.015, 3);
  }

  dispose(): void {
    this.root.remove(this.group);
    for (const tm of this.tiles.values()) tm.mesh?.geometry.dispose();
    this.mat.map?.dispose();
    this.mat.dispose();
    this.brickMat.map?.dispose();
    this.brickMat.dispose();
  }
}
