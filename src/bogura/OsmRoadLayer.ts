import * as THREE from 'three';
import { boguraRoadNet, type BoguraRoadNet } from './roads/BoguraRoadNet';
import { AREAS } from './areas/BoguraAreas';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { CITY_ROADS } from './BoguraAdmin';
import { BOGURA_OVERPASSES } from './roads/BoguraOverpassData';
import { FLY, FOOT_W, OSM_TILE, crossingNear, flyAt, flyBeside, flyLift, footInner, hasFootpath, loadTile, oneway, parallelGap, serviceLane, setOsmBase, type OsmLine, type OsmTile } from './OsmRoads';
import { ensureRoadLift, overpassRaise } from './RoadLift';
import { boguraCharSand, boguraWaterAt, makeWaterHit } from './water/BoguraWater';
import { Config } from '../core/Config';
import { Q } from '../core/Quality';

/**
 * OUR BOGURA light road layer (main thread): the OSM roads of the district as flat ribbons draped on the ground, one merged mesh per 5 km tile,
 * built for the tiles near the camera (one tile per frame) and dropped when far. Colour by class (asphalt, worn village road, earth track,
 * footpath), white edge lines on the main roads, a dashed centre line on the 2-lane ones. The ground is not cut: the roads are provisional
 * (Roktim corrects them later), so this is a visual layer. Inside a real area (AreaData) the area draws its own surface.
 */
/** Road tiles are built / dropped by the chunk load radius (Config.lod.distances[3]: 3600 m high, 2200 m OUR BOGURA, less on the low tiers): the same 0.89 / 1.28 ratio as the old 3200 / 4600. */
const showDist = (): number => Config.lod.distances[3] * 0.89;
const dropDist = (): number => Config.lod.distances[3] * 1.28;
const STEP = 8;
const LIFT = 0.09;
/** A highway bridge piece at a road overpass (tools/make_bogura_overpasses.py). */
function isOverpass(ax: number, az: number, bx: number, bz: number): boolean {
  const x = (ax + bx) / 2, z = (az + bz) / 2;
  return BOGURA_OVERPASSES.some(([cx, cz, , , h]) => Math.hypot(x - cx, z - cz) < h + 25);
}

const col = (hex: number): THREE.Color => new THREE.Color(hex);
const WHITE = col(0xeeeee6);
const SHOULDER = col(0x8b7b62);
const BFS_BED = col(0xffffff);
const BFS_EDGE = col(0xb88a78);
const BFS_EARTH = col(0x9a8a72);
const ASPH_HWY = col(0x4d4e51);
const ASPH_MAIN = col(0x5a5b5e);
const ASPH_ZILA = col(0x68686a);
const ASPH_TOWN = col(0x6b6a67);
const ASPH_WORN = col(0x626365);
const SHOULDER_HWY = col(0x8a7c66);
const VERGE = col(0x6d6a4c);
const DUST = col(0x9c8f76);
const MEDIAN = col(0x5c6b3a);
const FOOTPATH = col(0xb3aea4);
const KERB_FACE = col(0x9f9a90);
const STEEL = col(0xb9bec2);
const STEEL_DARK = col(0x8d9296);
/** kerb block paint: 0 black, 1 white (highway), 2 red, 3 white (city median) */
const KERB_COLS = [col(0x232323), col(0xeeeeea), col(0xb23a2e), col(0xf0ece4)];
function hash01(i: number, j: number): number {
  let h = (i * 374761393 + j * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const RCC = col(0xb4b1a9);
const CONCRETE = col(0xaaa79f);
const UNDER = col(0xa8a59d); // the shoulder under a bridge
const CC_UNDER = col(0xb3b0a8); // the cast concrete (CC) floor under an overpass deck
const PARAPET = col(0xcfccc3);
const PIER = col(0x9e9b93);
const BR_RED = col(0xc8352b);
const BR_WHITE = col(0xf1efe8);
const BR_KERB = col(0xb9b6ad);
const BR_LAMP = col(0x6d7176);
const RE_WALL = col(0xb8b2a4);
const SLAB = col(0x9c9a94);
const JOINT = col(0x8a857a); // overpass approach wall: the joints between the reinforced earth panels
/** Satmatha mor (the round island at the centre of the seven-road junction pad, BoguraRoadData pad at (8.8, -2.2)). */
const SATMATHA = { x: 8.8, z: -2.16 };
const SAT_KERB = col(0xd9b23a);
const SAT_PAVER = col(0xa29d93);
const SAT_SEAT = col(0xe08a2e);
const SAT_WHITE = col(0xeeeeea);
const SAT_STONE = col(0x8f8577);
const SAT_HEDGE = col(0x3f7a2e);
const SAT_HEDGE2 = col(0x2f6526);
const SAT_TILE = col(0xd8b48c);
const SAT_BLACK = col(0x202226);
const SAT_BOWL = col(0xbcbcb6); // overpass approach: concrete strip between the asphalt and the wall
const EARTH = col(0xd6d0c2); // (lighter: the earth texture darkens the ruts)
const EARTH_EDGE = col(0xbfb8a6);

/** A small unnamed village road out of town that is an earth (kacha) track: on a char always, elsewhere ~1 in 3 (hash of its first point). */
function isKacha(L: OsmLine): boolean {
  if (L.surf || L.c !== 2 || L.bridge || L.town || L.sl || L.name || L.real || L.fly) return false;
  const m = (L.p.length >> 2) << 1;
  if (boguraCharSand(L.p[m], L.p[m + 1]) > 0.5) return true;
  const h = Math.abs(Math.sin(L.p[0] * 12.9898 + L.p[1] * 78.233) * 43758.5453) % 1;
  return h < 0.33;
}

/**
 * REAL ASPHALT (2026-12-07, Roktim: "real asfalt road"): 256 px = 6 m of road (uv = world / 6). Light base (the vertex colour gives the
 * shade): a dense aggregate of dark and light stones, darker tar-sealed crack lines, a few patched repairs, oil drops and worn pale
 * patches. Values stay near white so the road colour per class still decides the look.
 */
function noiseTexture(): THREE.CanvasTexture {
  const N = 512;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f2f2f2';
  g.fillRect(0, 0, N, N);
  let seed = 5;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // aggregate: many tiny stones, dark and light
  for (let i = 0; i < 70000; i++) {
    const dark = rnd() < 0.55;
    const v = dark ? 150 + Math.floor(rnd() * 60) : 235 + Math.floor(rnd() * 20);
    g.fillStyle = `rgba(${v},${v},${v},${0.35 + rnd() * 0.5})`;
    const sz = 0.6 + rnd() * 1.6;
    g.fillRect(rnd() * N, rnd() * N, sz, sz);
  }
  // large soft tone variation (old / new tar)
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(${rnd() < 0.5 ? '120,120,120' : '255,255,255'},${0.03 + rnd() * 0.05})`;
    g.beginPath();
    g.arc(rnd() * N, rnd() * N, 20 + rnd() * 70, 0, Math.PI * 2);
    g.fill();
  }
  // patched repairs: darker rectangles with a crisp edge
  for (let i = 0; i < 3; i++) {
    const w = 40 + rnd() * 70, h = 30 + rnd() * 60;
    const x = rnd() * (N - w), y = rnd() * (N - h);
    g.fillStyle = 'rgba(95,95,95,0.28)';
    g.fillRect(x, y, w, h);
    g.strokeStyle = 'rgba(70,70,70,0.35)';
    g.lineWidth = 1.5;
    g.strokeRect(x, y, w, h);
  }
  // cracks: thin wandering dark lines (sealed with tar)
  g.lineCap = 'round';
  for (let i = 0; i < 9; i++) {
    let x = rnd() * N, y = rnd() * N, a = rnd() * Math.PI * 2;
    g.strokeStyle = `rgba(60,60,60,${0.25 + rnd() * 0.25})`;
    g.lineWidth = 0.8 + rnd() * 1.2;
    g.beginPath();
    g.moveTo(x, y);
    const steps = 8 + Math.floor(rnd() * 18);
    for (let k = 0; k < steps; k++) {
      a += (rnd() - 0.5) * 1.1;
      x += Math.cos(a) * 7;
      y += Math.sin(a) * 7;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // oil drops
  for (let i = 0; i < 25; i++) {
    g.fillStyle = `rgba(40,40,40,${0.06 + rnd() * 0.1})`;
    g.beginPath();
    g.ellipse(rnd() * N, rnd() * N, 2 + rnd() * 6, 1.5 + rnd() * 4, rnd() * 3, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * REAL EARTH (KACHA) ROAD (2026-12-07, Roktim: "real mati road"): uv = metres across / along the road / 4 (256 px = 4 m), u = 0 is the
 * centre line. Two hard, darker wheel ruts 0.8 m either side of the centre, a grassy hump between them, loose pale dust and clods on the
 * edges, puddle marks and hoof / foot prints. Near white so the vertex colour (EARTH) gives the soil colour.
 */
function earthTexture(): THREE.CanvasTexture {
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f0ea';
  g.fillRect(0, 0, N, N);
  let seed = 11;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // soil grain
  for (let i = 0; i < 26000; i++) {
    const v = 190 + Math.floor(rnd() * 65);
    g.fillStyle = `rgba(${v},${v - 6},${v - 14},0.5)`;
    g.fillRect(rnd() * N, rnd() * N, 1 + rnd() * 1.5, 1 + rnd() * 1.5);
  }
  // wheel ruts at u = +-0.2 (x = 51 and 205): compacted, darker, a little wavy
  for (const cx of [51, 205]) {
    for (let y = 0; y < N; y += 2) {
      const x = cx + Math.sin((y / N) * Math.PI * 4) * 3;
      g.fillStyle = 'rgba(120,108,92,0.32)';
      g.fillRect(x - 11, y, 22, 2);
      g.fillStyle = 'rgba(95,84,70,0.22)';
      g.fillRect(x - 6, y, 12, 2);
    }
  }
  // grassy hump in the middle (x around 0 / 256) and grass at the far edges (x around 128 = 2 m out)
  const tuft = (x: number, y: number, a: number): void => {
    g.strokeStyle = `rgba(${90 + rnd() * 40},${150 + rnd() * 50},${60 + rnd() * 30},${a})`;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (rnd() - 0.5) * 5, y - 3 - rnd() * 5);
    g.stroke();
  };
  for (let i = 0; i < 900; i++) {
    const side = rnd() < 0.5 ? rnd() * 16 : N - rnd() * 16;
    tuft(side, rnd() * N, 0.55);
  }
  for (let i = 0; i < 1400; i++) tuft(128 + (rnd() - 0.5) * 70 * rnd(), rnd() * N, 0.6);
  // dry puddle marks (cracked mud) and clods
  for (let i = 0; i < 6; i++) {
    const x = (rnd() < 0.5 ? 51 : 205) + (rnd() - 0.5) * 20, y = rnd() * N;
    g.fillStyle = 'rgba(150,135,115,0.25)';
    g.beginPath();
    g.ellipse(x, y, 10 + rnd() * 10, 18 + rnd() * 20, 0, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 160; i++) {
    g.fillStyle = `rgba(110,95,78,${0.2 + rnd() * 0.25})`;
    g.beginPath();
    g.arc(rnd() * N, rnd() * N, 0.8 + rnd() * 2, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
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

/**
 * PHONE PERF: which points of a draped line (x, y, z ...) a solid ribbon needs. A point is skipped when it lies within 2.5 cm (sideways and in height)
 * of the straight piece between the last kept point and the next one; the ends, the bends and the slope changes stay. Runs are capped at 160 m.
 */
function keepMask(pts: number[]): Uint8Array {
  const n = pts.length / 3, keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const TOL = 0.025;
  let a = 0;
  for (let e = 2; e < n; e++) {
    const ax = pts[a * 3], ay = pts[a * 3 + 1], az = pts[a * 3 + 2];
    const ex = pts[e * 3], ey = pts[e * 3 + 1], ez = pts[e * 3 + 2];
    const dx = ex - ax, dz = ez - az, len = Math.hypot(dx, dz);
    let ok = len <= 160 && len > 1e-6;
    for (let k = a + 1; ok && k < e; k++) {
      const px = pts[k * 3] - ax, pz = pts[k * 3 + 2] - az;
      const t = (px * dx + pz * dz) / (len * len);
      if (t <= 0 || t >= 1) { ok = false; break; } // turns back: keep
      if (Math.abs(px * dz - pz * dx) / len > TOL) ok = false;
      else if (Math.abs(pts[k * 3 + 1] - (ay + (ey - ay) * t)) > TOL) ok = false;
    }
    if (!ok) { keep[e - 1] = 1; a = e - 1; }
  }
  return keep;
}

/**
 * PHONE PERF: the tile geometry (one mesh for a 5 km tile) is cut into square cells of `cell` m by triangle; the cells share the vertex buffers
 * (no copy on the GPU), only the index list is split, so a cell behind the camera or out of view is not drawn (frustum culling per cell).
 */
function splitCells(g: THREE.BufferGeometry, cell: number): THREE.BufferGeometry[] {
  const idx = g.index;
  if (!idx || cell <= 0) return [g];
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const lists = new Map<string, number[]>();
  const ia = idx.array;
  for (let t = 0; t < ia.length; t += 3) {
    const v = ia[t];
    const key = `${Math.floor(pos.getX(v) / cell)}_${Math.floor(pos.getZ(v) / cell)}`;
    let l = lists.get(key);
    if (!l) lists.set(key, (l = []));
    l.push(ia[t], ia[t + 1], ia[t + 2]);
  }
  if (lists.size <= 1) return [g];
  const out: THREE.BufferGeometry[] = [];
  for (const l of lists.values()) {
    const c = new THREE.BufferGeometry();
    for (const name of Object.keys(g.attributes)) c.setAttribute(name, g.getAttribute(name));
    c.setIndex(l);
    c.computeBoundingSphere();
    out.push(c);
  }
  return out;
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
    // PHONE PERF (2026-12-08): the line is resampled every 8 m to drape it on the ground, but Bogura is flat and most roads are straight, so most of
    // those points lie on the straight line between their neighbours. A solid (not dashed) ribbon skips them: the same shape within 2-3 cm, 3-6x fewer triangles.
    const keep = dash <= 0 && n > 2 ? keepMask(pts) : null;
    for (let k = 0; k < n; k++) {
      if (k > 0 && keep && !keep[k]) { along += Math.hypot(pts[k * 3] - pts[k * 3 - 3], pts[k * 3 + 2] - pts[k * 3 - 1]); continue; }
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
  /** One free quad a b c d (x, y, z each), uv = world / 6, normal up (flat strips, kerb faces). */
  quad(a: number[], b: number[], c: number[], d: number[], color: THREE.Color): void {
    const L = this.p.length / 3;
    for (const q of [a, b, c, d]) {
      this.p.push(q[0], q[1], q[2]);
      this.c.push(color.r, color.g, color.b);
      this.uv.push(q[0] / 6 + q[1] / 6, q[2] / 6);
    }
    this.i.push(L, L + 1, L + 2, L, L + 2, L + 3, L, L + 2, L + 1, L, L + 3, L + 2); // both faces
  }
  /** One single-sided quad a b c d, wound so that it is seen from the side the direction (fx, fy, fz) points to (normal up, like quad). */
  quadFacing(a: number[], b: number[], c: number[], d: number[], color: THREE.Color, fx: number, fy: number, fz: number): void {
    const L = this.p.length / 3;
    for (const q of [a, b, c, d]) {
      this.p.push(q[0], q[1], q[2]);
      this.c.push(color.r, color.g, color.b);
      this.uv.push(q[0] / 6 + q[1] / 6, q[2] / 6);
    }
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const dot = (uy * vz - uz * vy) * fx + (uz * vx - ux * vz) * fy + (ux * vy - uy * vx) * fz;
    if (dot >= 0) this.i.push(L, L + 1, L + 2, L, L + 2, L + 3);
    else this.i.push(L, L + 2, L + 1, L, L + 3, L + 2);
  }
  /** One single-sided quad (structures: lit by computed normals). */
  quad1(a: number[], b: number[], c: number[], d: number[], color: THREE.Color): void {
    const L = this.p.length / 3;
    for (const q of [a, b, c, d]) {
      this.p.push(q[0], q[1], q[2]);
      this.c.push(color.r, color.g, color.b);
      this.uv.push((q[0] + q[2]) / 4, q[1] / 4);
    }
    this.i.push(L, L + 1, L + 2, L, L + 2, L + 3);
  }
  /** A box (piers): centre x, z, from y0 to y1, half sizes hx (across) / hz (along), turned to (tx, tz). */
  box(x: number, z: number, y0: number, y1: number, hx: number, hz: number, tx: number, tz: number, color: THREE.Color): void {
    const nx = -tz, nz = tx;
    const P = (u: number, v: number, y: number): number[] => [x + nx * u + tx * v, y, z + nz * u + tz * v];
    const c = [P(-hx, -hz, 0), P(hx, -hz, 0), P(hx, hz, 0), P(-hx, hz, 0)];
    for (let k = 0; k < 4; k++) {
      const a = c[k], b = c[(k + 1) % 4];
      this.quad1([a[0], y0, a[2]], [b[0], y0, b[2]], [b[0], y1, b[2]], [a[0], y1, a[2]], color);
    }
  }
  solidGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.i);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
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
/**
 * REAL ROADS: the stretches of a draped OSM line (x, y, z ...) that do NOT lie on the asphalt of a numbered road; the cut points are found
 * by bisection, so the ribbon stops right at the asphalt edge. A road that goes on from the very end of a numbered road is not cut.
 */
function cutByReal(pts: number[], net: BoguraRoadNet): number[][] {
  const n = pts.length / 3;
  const on = (x: number, z: number): boolean => net.onAsphalt(x, z, 0, true);
  const out: number[][] = [];
  let cur: number[] = [];
  let prevIn = on(pts[0], pts[2]);
  if (!prevIn) cur.push(pts[0], pts[1], pts[2]);
  for (let k = 1; k < n; k++) {
    const x = pts[k * 3], y = pts[k * 3 + 1], z = pts[k * 3 + 2];
    const isIn = on(x, z);
    if (isIn !== prevIn) {
      let lo = 0, hi = 1;
      const ax = pts[k * 3 - 3], ay = pts[k * 3 - 2], az = pts[k * 3 - 1];
      for (let it = 0; it < 12; it++) {
        const t = (lo + hi) / 2;
        if (on(ax + (x - ax) * t, az + (z - az) * t) === prevIn) lo = t;
        else hi = t;
      }
      const t = prevIn ? hi : lo;
      const e = [ax + (x - ax) * t, ay + (y - ay) * t, az + (z - az) * t];
      if (prevIn) cur = [...e];
      else { cur.push(...e); out.push(cur); cur = []; }
    }
    if (!isIn) cur.push(x, y, z);
    prevIn = isIn;
  }
  if (cur.length) out.push(cur);
  return out.filter((q) => q.length >= 6);
}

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

interface TileMesh { key: string; mesh: THREE.Mesh | null; cx: number; cz: number; body?: RAPIER.RigidBody | null }

/** Road furniture of one tile, collected while the ribbons are built. */
interface Props {
  kerb: number[]; kerbCol: number[]; post: number[]; rails: Builder; walls: [number, number, number, number, number, number][];
  /** flyover structures (deck sides, parapets, piers, walls) and the deck surfaces (one trimesh collider per tile) */
  st: Builder; deck: number[]; deckIdx: number[]; boxes: [number, number, number, number, number, number, number, number][];
}

export class OsmRoadLayer {
  readonly group = new THREE.Group();
  private readonly mat: THREE.MeshLambertMaterial;
  /** brick flat soling (local village roads) */
  private readonly brickMat: THREE.MeshLambertMaterial;
  /** earth (kacha) roads: ruts, grass hump, soil grain */
  private readonly earthMat: THREE.MeshLambertMaterial;
  private readonly tiles = new Map<string, TileMesh>();
  private readonly queue: OsmTile[] = [];
  private readonly wanted = new Set<string>();

  constructor(
    private readonly root: THREE.Object3D,
    private readonly ground: (x: number, z: number) => number,
    private readonly physics: PhysicsWorld | null = null,
    private readonly origin: { x: number; z: number } = { x: 0, z: 0 },
  ) {
    this.group.name = 'bogura-osm-roads';
    root.add(this.group);
    setOsmBase(new URL(`${import.meta.env.BASE_URL}data/osm-roads/`, location.href).href);
    this.mat = new THREE.MeshLambertMaterial({ vertexColors: true, map: noiseTexture(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    this.brickMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: brickTexture(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    this.earthMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: earthTexture(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  }

  private readonly net = boguraRoadNet();
  private readonly kerbGeo = new THREE.BoxGeometry(1.0, 0.32, 0.3);
  private readonly postGeo = new THREE.BoxGeometry(0.12, 0.85, 0.12);
  /** the earth-road builder of the tile being built (null outside build) */
  private earthB: Builder | null = null;
  private readonly propMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  private readonly railMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private readonly stMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });

  /** Camera position (absolute world x, z). */
  update(x: number, z: number): void {
    const ti = Math.floor(x / OSM_TILE), tj = Math.floor(z / OSM_TILE);
    for (let i = ti - 1; i <= ti + 1; i++) for (let j = tj - 1; j <= tj + 1; j++) {
      const key = `${i}_${j}`;
      const d = this.boxDist(i, j, x, z);
      if (d > showDist() || this.tiles.has(key) || this.wanted.has(key)) continue;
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
      if (this.boxDist(t.i, t.j, x, z) <= dropDist()) {
        const { mesh, body } = this.build(t);
        this.group.add(mesh);
        this.tiles.set(key, { key, mesh, cx: t.i, cz: t.j, body });
      } else this.wanted.delete(key);
    }
    // drop far tiles
    for (const [key, tm] of this.tiles) {
      if (this.boxDist(tm.cx, tm.cz, x, z) <= dropDist()) continue;
      if (tm.mesh) {
        this.group.remove(tm.mesh);
        tm.mesh.geometry.dispose();
        for (const ch of tm.mesh.children) (ch as THREE.Mesh).geometry?.dispose();
      }
      if (tm.body && this.physics) this.physics.world.removeRigidBody(tm.body);
      this.tiles.delete(key);
      this.wanted.delete(key);
    }
  }

  private boxDist(i: number, j: number, x: number, z: number): number {
    const x0 = i * OSM_TILE, z0 = j * OSM_TILE;
    const dx = Math.max(x0 - x, 0, x - (x0 + OSM_TILE)), dz = Math.max(z0 - z, 0, z - (z0 + OSM_TILE));
    return Math.hypot(dx, dz);
  }

  private build(t: OsmTile): { mesh: THREE.Mesh; body: RAPIER.RigidBody | null } {
    const b = new Builder();
    const bb = new Builder();
    const eb = new Builder(); // earth roads
    this.earthB = eb;
    const pr: Props = { kerb: [], kerbCol: [], post: [], rails: new Builder(), walls: [], st: new Builder(), deck: [], deckIdx: [], boxes: [] };
    // draw order: small roads first, main roads on top (same height, later = drawn over by polygon order within one mesh)
    const lines = [...t.lines].sort((a, c) => c.c - a.c);
    const wbs = this.planWaterBridges(lines);
    for (const L of lines) for (const part of outsideAreas(L.p)) this.line(b, L, part, bb, pr);
    this.drawWaterBridges(b, pr, wbs);
    if (Math.floor(SATMATHA.x / OSM_TILE) === t.i && Math.floor(SATMATHA.z / OSM_TILE) === t.j) this.satmatha(pr);
    const cells = splitCells(b.geometry(), Q.roadCell);
    const mesh = new THREE.Mesh(cells[0], this.mat);
    for (let k = 1; k < cells.length; k++) {
      const cm = new THREE.Mesh(cells[k], this.mat);
      cm.name = 'road-cell';
      cm.receiveShadow = true;
      cm.matrixAutoUpdate = false;
      mesh.add(cm);
    }
    this.addProps(mesh, pr);
    const body = this.colliders(pr);
    if (eb.i.length) {
      const em = new THREE.Mesh(eb.geometry(), this.earthMat);
      em.name = 'earth-roads';
      em.receiveShadow = true;
      em.matrixAutoUpdate = false;
      mesh.add(em);
    }
    this.earthB = null;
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
    return { mesh, body };
  }

  /** deck level (m) of every water-bridge line of the tile being built */
  private readonly wbLevel = new Map<OsmLine, number>();

  /**
   * Water bridges: the OSM bridge is cut in several pieces. Pieces that touch (ends within 1.5 m) form one bridge; its deck is FLAT at the
   * highest ground of its points that are outside the river bank (so the bank slope never buries it, and the pieces always join).
   */
  private planWaterBridges(lines: OsmLine[]): { lines: OsmLine[]; level: number }[] {
    this.wbLevel.clear();
    const w = lines.filter((l) => l.wb);
    if (!w.length) return [];
    const par = w.map((_, i) => i);
    const find = (i: number): number => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    const ends = (l: OsmLine): number[] => [l.p[0], l.p[1], l.p[l.p.length - 2], l.p[l.p.length - 1]];
    for (let i = 0; i < w.length; i++) for (let j = i + 1; j < w.length; j++) {
      const a = ends(w[i]), c = ends(w[j]);
      for (let u = 0; u < 2; u++) for (let v = 0; v < 2; v++) if (Math.hypot(a[u * 2] - c[v * 2], a[u * 2 + 1] - c[v * 2 + 1]) < 1.5) par[find(i)] = find(j);
    }
    const hit = makeWaterHit();
    const best = new Map<number, number>();
    const fallback = new Map<number, number>();
    for (let i = 0; i < w.length; i++) {
      const r = find(i), p = w[i].p;
      for (let k = 0; k + 3 < p.length; k += 2) {
        const n = Math.max(1, Math.ceil(Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]) / 4));
        for (let s = 0; s <= n; s++) {
          const x = p[k] + ((p[k + 2] - p[k]) * s) / n, z = p[k + 1] + ((p[k + 3] - p[k + 1]) * s) / n;
          const g = this.ground(x, z) + LIFT;
          if (!boguraWaterAt(x, z, hit) || hit.sd < -(hit.bank * 2 + 1)) best.set(r, Math.max(best.get(r) ?? -Infinity, g)); // beyond the bank slope = natural ground
        }
      }
      // no dry point at all: the highest ground at the two ends
      const e = ends(w[i]);
      fallback.set(r, Math.max(fallback.get(r) ?? -Infinity, this.ground(e[0], e[1]) + LIFT, this.ground(e[2], e[3]) + LIFT));
    }
    const groups = new Map<number, OsmLine[]>();
    for (let i = 0; i < w.length; i++) { const r = find(i); this.wbLevel.set(w[i], (best.get(r) ?? fallback.get(r)) as number); const g = groups.get(r); if (g) g.push(w[i]); else groups.set(r, [w[i]]); }
    return [...groups.entries()].map(([r, ls]) => ({ lines: ls, level: (best.get(r) ?? fallback.get(r)) as number }));
  }

  /** ONE real bridge per crossing: a straight deck between the two farthest ends of the OSM pieces, asphalt + lane lines, then the structure (waterBridge). */
  private drawWaterBridges(b: Builder, pr: Props, list: { lines: OsmLine[]; level: number }[]): void {
    for (const { lines, level } of list) {
      const v: number[] = [];
      let wMax = 3.5;
      for (const L of lines) { wMax = Math.max(wMax, L.w); for (let k = 0; k < L.p.length; k += 2) v.push(L.p[k], L.p[k + 1]); }
      let ia = 0, ib = 0, bd = -1;
      for (let i = 0; i < v.length; i += 2) for (let j = i + 2; j < v.length; j += 2) { const d = Math.hypot(v[i] - v[j], v[i + 1] - v[j + 1]); if (d > bd) { bd = d; ia = i; ib = j; } }
      if (bd < 8) continue;
      const ax = v[ia], az = v[ia + 1], bx = v[ib], bz = v[ib + 1];
      const n = Math.max(2, Math.ceil(bd / 8));
      const pts: number[] = [];
      for (let k = 0; k <= n; k++) pts.push(ax + ((bx - ax) * k) / n, level, az + ((bz - az) * k) / n);
      const hw = wMax / 2;
      b.ribbon(pts, hw, 0, ASPH_MAIN, 0.02);
      if (wMax >= 5) {
        b.ribbon(pts, 0.07, hw - 0.3, WHITE, 0.03);
        b.ribbon(pts, 0.07, -(hw - 0.3), WHITE, 0.03);
        b.ribbon(pts, 0.07, 0, WHITE, 0.03, 6);
      }
      this.waterBridge(lines[0], pts, hw, pr);
    }
  }

  /** Kerb blocks (instanced, painted), guardrail posts (instanced) and rails (one mesh) as children of the tile mesh. */
  private addProps(mesh: THREE.Mesh, pr: Props): void {
    const n = pr.kerb.length / 5;
    if (n) {
      const im = new THREE.InstancedMesh(this.kerbGeo, this.propMat, n);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
      for (let k = 0; k < n; k++) {
        const o = k * 5;
        e.set(0, pr.kerb[o + 3], 0);
        q.setFromEuler(e);
        const tall = pr.kerb[o + 4];
        sc.set(1, tall, 1);
        m.compose(v.set(pr.kerb[o], pr.kerb[o + 1] + (0.32 * tall) / 2 - 0.04, pr.kerb[o + 2]), q, sc);
        im.setMatrixAt(k, m);
        im.setColorAt(k, KERB_COLS[pr.kerbCol[k]]);
      }
      im.receiveShadow = true;
      im.computeBoundingSphere();
      mesh.add(im);
    }
    const np = pr.post.length / 3;
    if (np) {
      const im = new THREE.InstancedMesh(this.postGeo, this.propMat, np);
      const m = new THREE.Matrix4();
      for (let k = 0; k < np; k++) {
        m.makeTranslation(pr.post[k * 3], pr.post[k * 3 + 1] + 0.42, pr.post[k * 3 + 2]);
        im.setMatrixAt(k, m);
        im.setColorAt(k, STEEL);
      }
      im.computeBoundingSphere();
      mesh.add(im);
    }
    if (pr.st.i.length) {
      const sm = new THREE.Mesh(pr.st.solidGeometry(), this.stMat);
      sm.name = 'flyovers';
      sm.castShadow = true;
      sm.receiveShadow = true;
      mesh.add(sm);
    }
    if (pr.rails.i.length) {
      const rm = new THREE.Mesh(pr.rails.geometry(), this.railMat);
      rm.name = 'guardrails';
      rm.castShadow = true;
      mesh.add(rm);
    }
  }

  /** Guardrails and kerb rows are solid: one fixed body per tile, a thin box per piece. */
  private colliders(pr: Props): RAPIER.RigidBody | null {
    if (!this.physics || (!pr.walls.length && !pr.deck.length && !pr.boxes.length)) return null;
    const R = this.physics.RAPIER, world = this.physics.world, o = this.origin;
    const body = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(-o.x, 0, -o.z));
    // PERFORMANCE (Roktim 2026-12-06: laptop hot, 40700 colliders): the 8 m pieces of one straight kerb / rail row are joined into one longer box
    // (same direction within ~3 degrees, same height within 0.25 m, at most 48 m), so a long guardrail is a few colliders, not one per 8 m
    const joined: [number, number, number, number, number, number][] = [];
    let cur: [number, number, number, number, number, number] | null = null;
    for (const w of pr.walls) {
      if (cur) {
        const cdx = cur[2] - cur[0], cdz = cur[3] - cur[1], clen = Math.hypot(cdx, cdz) || 1;
        const ndx = w[2] - w[0], ndz = w[3] - w[1], nlen = Math.hypot(ndx, ndz) || 1;
        const touch = Math.hypot(w[0] - cur[2], w[1] - cur[3]) < 0.05;
        const dir = (cdx * ndx + cdz * ndz) / (clen * nlen) > 0.9986;
        const top = Math.abs(w[4] + w[5] - (cur[4] + cur[5])) < 0.25 && Math.abs(w[4] - cur[4]) < 0.25;
        if (touch && dir && top && Math.hypot(w[2] - cur[0], w[3] - cur[1]) <= 48) { const topM = Math.max(cur[4] + cur[5], w[4] + w[5]); cur[2] = w[2]; cur[3] = w[3]; cur[4] = Math.min(cur[4], w[4]); cur[5] = topM - cur[4]; continue; }
        joined.push(cur);
      }
      cur = [w[0], w[1], w[2], w[3], w[4], w[5]];
    }
    if (cur) joined.push(cur);
    for (const [ax, az, bx, bz, y, h] of joined) {
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.2) continue;
      const yaw = Math.atan2(bx - ax, bz - az);
      world.createCollider(
        R.ColliderDesc.cuboid(0.12, h / 2, len / 2).setTranslation((ax + bx) / 2, y + h / 2, (az + bz) / 2).setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }).setFriction(0.4),
        body,
      );
    }
    // flyover decks (the driving surface) and piers
    if (pr.deckIdx.length) world.createCollider(R.ColliderDesc.trimesh(new Float32Array(pr.deck), new Uint32Array(pr.deckIdx)).setFriction(0.9), body);
    for (const [x, z, y0, y1, hx, hz, tx, tz] of pr.boxes) {
      const yaw = Math.atan2(tx, tz);
      world.createCollider(R.ColliderDesc.cuboid(hx, (y1 - y0) / 2, hz).setTranslation(x, (y0 + y1) / 2, z).setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }), body);
    }
    return body;
  }

  private line(b: Builder, L: OsmLine, p: number[], bb: Builder, pr: Props, given?: number[]): void {
    if (L.wb) return; // a real water bridge: drawn once per bridge by drawWaterBridges (all its OSM pieces together)
    if (given) {
      if (given.length >= 6) this.surface(b, L, given, bb, pr);
      return;
    }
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
      let y0 = pts[1], y1 = pts[(n - 1) * 3 + 1];
      const flat = L.wb ? this.wbLevel.get(L) : undefined;
      if (flat !== undefined) { y0 = flat; y1 = flat; } // water bridge: one flat deck level for the whole bridge (all its OSM pieces)
      for (let k = 0; k < n; k++) pts[k * 3 + 1] = flat !== undefined ? flat : Math.max(pts[k * 3 + 1], y0 + ((y1 - y0) * k) / (n - 1));
    }
    const hw = L.w / 2;
    if (L.fly) { this.flyover(b, L, pts, hw, pr); return; }
    if (!L.real && !L.bridge && this.net) {
      // REAL ROADS: an OSM ribbon stops at the asphalt edge of a numbered road (that asphalt is the EVCity ribbon), so nothing lies on it
      const parts = cutByReal(pts, this.net);
      if (parts.length !== 1 || parts[0].length !== pts.length) {
        for (const q of parts) this.line(b, L, [], bb, pr, q);
        return;
      }
    }
    this.surface(b, L, pts, bb, pr);
    if (!L.bridge && !L.fly && !L.sl) this.underBridge(b, L, pts);
    if (L.real && L.c === 0 && !L.sl && !L.bridge) this.approachWalls(L, pts, pr);
    if (L.wb && n >= 2) this.waterBridge(L, pts, hw, pr);
    if (L.bridge && L.c === 0 && n >= 2 && isOverpass(pts[0], pts[2], pts[(n - 1) * 3], pts[(n - 1) * 3 + 2])) this.overpass(L, pts, hw, pr);
  }

  /**
   * SATMATHA MOR (Roktim's photos): the round island in the middle of the seven-road junction pad. Grey paver ring with a yellow kerb and
   * orange curved seats, a low white wall with a steel railing, a garden of river stones and hedges, and the monument in the middle: a tiled
   * pedestal with four wing walls, a black tiled column and a wide bowl with a white globe lamp on top.
   */
  private satmatha(pr: Props): void {
    const { x: cx, z: cz } = SATMATHA;
    // the pad is draped on the ground, which is not quite flat here: the island stands on the highest point of its outline
    let g = this.ground(cx, cz);
    for (let k = 0; k < 16; k++) g = Math.max(g, this.ground(cx + 8.2 * Math.cos((k / 16) * Math.PI * 2), cz + 8.2 * Math.sin((k / 16) * Math.PI * 2)));
    const y0 = g + LIFT;
    const st = pr.st;
    const N = 48;
    const P = (r: number, a: number, y: number): number[] => [cx + r * Math.cos(a), y, cz + r * Math.sin(a)];
    const both = (a: number[], b: number[], c: number[], d: number[], col: THREE.Color): void => st.quad1(a, b, c, d, col);
    // a box with its top cap (Builder.box has only the sides)
    const box = (x: number, z: number, ya: number, yb: number, hx: number, hz: number, tx: number, tz: number, col: THREE.Color): void => {
      st.box(x, z, ya, yb, hx, hz, tx, tz, col);
      const nx = -tz, nz = tx;
      const Q = (u: number, v: number): number[] => [x + nx * u + tx * v, yb, z + nz * u + tz * v];
      st.quad1(Q(-hx, -hz), Q(hx, -hz), Q(hx, hz), Q(-hx, hz), col);
    };
    const ring = (r0: number, r1: number, y: number, col: THREE.Color): void => {
      for (let k = 0; k < N; k++) { const a = (k / N) * Math.PI * 2, b = ((k + 1) / N) * Math.PI * 2; both(P(r0, a, y), P(r0, b, y), P(r1, b, y), P(r1, a, y), col); }
    };
    const wall = (r: number, ya: number, yb: number, col: THREE.Color): void => {
      for (let k = 0; k < N; k++) { const a = (k / N) * Math.PI * 2, b = ((k + 1) / N) * Math.PI * 2; both(P(r, a, ya), P(r, b, ya), P(r, b, yb), P(r, a, yb), col); }
    };
    // sizes from Roktim's satellite image with its scale bar (9.2 px = 1 m): paver ring 16.3 m across, the white wall 13.8 m
    const R_OUT = 8.2, R_WALL = 6.9;
    // paver ring + yellow kerb
    wall(R_OUT, y0 - 0.1, y0 + 0.2, SAT_KERB);
    ring(R_WALL, R_OUT, y0 + 0.2, SAT_PAVER);
    // orange curved seats round the wall
    for (let k = 0; k < 10; k++) {
      const a = ((k + 0.5) / 10) * Math.PI * 2, x = cx + 7.55 * Math.cos(a), z = cz + 7.55 * Math.sin(a);
      box(x, z, y0 + 0.2, y0 + 0.65, 0.25, 0.9, -Math.sin(a), Math.cos(a), SAT_SEAT);
    }
    // low white wall + steel railing
    wall(R_WALL, y0 + 0.2, y0 + 1.0, SAT_WHITE);
    wall(R_WALL - 0.3, y0 + 0.6, y0 + 1.0, SAT_WHITE);
    ring(R_WALL - 0.3, R_WALL, y0 + 1.0, SAT_WHITE);
    for (let k = 0; k < 30; k++) {
      const a = (k / 30) * Math.PI * 2;
      box(cx + (R_WALL - 0.15) * Math.cos(a), cz + (R_WALL - 0.15) * Math.sin(a), y0 + 1.0, y0 + 2.0, 0.03, 0.03, 1, 0, STEEL);
    }
    for (const h of [1.45, 1.95]) wall(R_WALL - 0.15, y0 + h, y0 + h + 0.05, STEEL);
    // garden: river stones, a hedge ring and a few bushes
    ring(0, R_WALL - 0.3, y0 + 0.6, SAT_STONE);
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2, x = cx + 5.6 * Math.cos(a), z = cz + 5.6 * Math.sin(a);
      box(x, z, y0 + 0.6, y0 + 1.5, 0.55, 1.0, -Math.sin(a), Math.cos(a), k % 2 ? SAT_HEDGE : SAT_HEDGE2);
    }
    for (const a of [0.5, 2.1, 3.7, 5.2]) st.box(cx + 3.7 * Math.cos(a), cz + 3.7 * Math.sin(a), y0 + 0.6, y0 + 2.6, 0.6, 0.6, 1, 0, SAT_HEDGE2);
    // the monument: tiled pedestal, four wing walls, black column, bowl + globe lamp
    box(cx, cz, y0 + 0.6, y0 + 1.4, 1.6, 1.6, 1, 0, SAT_TILE);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4, tx = Math.cos(a), tz = Math.sin(a);
      box(cx + tx * 1.5, cz + tz * 1.5, y0 + 1.4, y0 + 3.2, 0.22, 0.9, tx, tz, SAT_TILE);
      box(cx + tx * 2.4, cz + tz * 2.4, y0 + 0.6, y0 + 2.0, 0.22, 0.5, tx, tz, SAT_TILE);
    }
    box(cx, cz, y0 + 1.4, y0 + 7.0, 0.6, 0.6, 1, 0, SAT_BLACK);
    // bowl: an upside-down square frustum 1.4 m -> 3.4 m wide, then the lamp
    const yb0 = y0 + 7.0, yb1 = y0 + 8.1, h0 = 0.6, h1 = 1.5;
    const c0 = [[-h0, -h0], [h0, -h0], [h0, h0], [-h0, h0]], c1 = [[-h1, -h1], [h1, -h1], [h1, h1], [-h1, h1]];
    for (let k = 0; k < 4; k++) {
      const m = (k + 1) % 4;
      both([cx + c0[k][0], yb0, cz + c0[k][1]], [cx + c0[m][0], yb0, cz + c0[m][1]], [cx + c1[m][0], yb1, cz + c1[m][1]], [cx + c1[k][0], yb1, cz + c1[k][1]], SAT_BOWL);
    }
    both([cx - h1, yb1, cz - h1], [cx + h1, yb1, cz - h1], [cx + h1, yb1, cz + h1], [cx - h1, yb1, cz + h1], SAT_BOWL);
    box(cx, cz, yb1, yb1 + 0.5, 0.15, 0.15, 1, 0, STEEL);
    box(cx, cz, yb1 + 0.5, yb1 + 1.1, 0.32, 0.32, 1, 0, SAT_WHITE);
    // walkable surfaces (the paver ring, the garden): a trimesh fan each, so nobody sinks into the island
    const fan = (r0: number, r1: number, y: number): void => {
      for (let k = 0; k < N; k++) {
        const a = (k / N) * Math.PI * 2, b = ((k + 1) / N) * Math.PI * 2, v0 = pr.deck.length / 3;
        pr.deck.push(...P(r0, a, y), ...P(r0, b, y), ...P(r1, a, y), ...P(r1, b, y));
        pr.deckIdx.push(v0, v0 + 2, v0 + 1, v0 + 1, v0 + 2, v0 + 3);
      }
    };
    fan(R_WALL, R_OUT, y0 + 0.2);
    fan(0.01, R_WALL - 0.3, y0 + 0.6);
    // colliders: the island edge (cars stop at the kerb ring) and the column
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2, b = ((k + 1) / 24) * Math.PI * 2;
      pr.walls.push([cx + R_OUT * Math.cos(a), cz + R_OUT * Math.sin(a), cx + R_OUT * Math.cos(b), cz + R_OUT * Math.sin(b), y0 - 0.1, 0.5]);
      pr.walls.push([cx + R_WALL * Math.cos(a), cz + R_WALL * Math.sin(a), cx + R_WALL * Math.cos(b), cz + R_WALL * Math.sin(b), y0 + 0.2, 1.8]);
    }
    pr.boxes.push([cx, cz, y0, y0 + 8.1, 1.6, 1.6, 1, 0]);
  }

  /**
   * UNDER A BRIDGE (Roktim 2026-12-06: "bridge er niche so jiagai concrite"): where a road passes under an overpass deck or a bazar flyover, the
   * shoulder (or footpath) place on both sides of its asphalt is concrete, not gravel. Only roads that CROSS the bridge (not those running along it).
   */
  private underBridge(b: Builder, L: OsmLine, pts: number[]): void {
    const n = pts.length / 3;
    const a0 = L.asph ?? L.w / 2;
    const sh = Math.max(1, L.edge ? L.edge - a0 : 1.5);
    let run: number[] = [];
    const flush = (): void => {
      if (run.length >= 6) for (const sd of [1, -1]) b.ribbon(run, sh / 2, sd * (a0 + sh / 2 + 0.02), UNDER, 0.08);
      run = [];
    };
    for (let k = 0; k < n; k++) {
      const x = pts[k * 3], z = pts[k * 3 + 2];
      const a = Math.max(0, k - 1), c = Math.min(n - 1, k + 1);
      let tx = pts[c * 3] - pts[a * 3], tz = pts[c * 3 + 2] - pts[a * 3 + 2];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl; tz /= tl;
      let under = false;
      for (const o of BOGURA_OVERPASSES) {
        const ex = x - o[0], ez = z - o[1];
        if (Math.abs(ex * o[2] + ez * o[3]) < o[4] + 1 && Math.abs(ex * o[3] - ez * o[2]) < 14 && Math.abs(tx * o[2] + tz * o[3]) < 0.7) { under = true; break; }
      }
      if (!under) {
        const f = flyAt(x, z, 7);
        if (f && Math.abs(tx * f.tx + tz * f.tz) < 0.7) under = true;
      }
      if (under) run.push(x, pts[k * 3 + 1], z); else flush();
    }
    flush();
  }

  /** ROAD OVERPASS APPROACH (Roktim's Shimabari photo): the raised main lanes stand between vertical RHD reinforced earth walls (concrete
   *  panels) with a low parapet on top; the service lane runs on the ground at the foot of the wall. */
  private approachWalls(L: OsmLine, pts: number[], pr: Props): void {
    const n = pts.length / 3;
    // RoadLift ends the raised top 0.3 m outside the asphalt with a near vertical drop; the terrain lattice smears that drop over about one
    // cell, so the wall stands 2.6 m out (hides it) and a concrete slab at road level covers the strip between the asphalt and the wall
    const a0 = L.asph ?? L.w / 2;
    const d = a0 + 2.6;
    for (let k = 0; k + 1 < n; k++) {
      const ax0 = pts[k * 3], az0 = pts[k * 3 + 2], bx0 = pts[k * 3 + 3], bz0 = pts[k * 3 + 5];
      if (overpassRaise(ax0, az0) < 0.3 && overpassRaise(bx0, bz0) < 0.3) continue;
      const len = Math.hypot(bx0 - ax0, bz0 - az0) || 1, tx = (bx0 - ax0) / len, tz = (bz0 - az0) / len, nx = -tz, nz = tx;
      const m = Math.max(1, Math.ceil(len / 3));
      for (let s = 0; s < m; s++) {
        const ax = ax0 + ((bx0 - ax0) * s) / m, az = az0 + ((bz0 - az0) * s) / m, bx = ax0 + ((bx0 - ax0) * (s + 1)) / m, bz = az0 + ((bz0 - az0) * (s + 1)) / m;
        // the carriageway deck: the terrain mesh stays on the ground under the ramp (RoadLift mesh mode), so cars drive on this collider
        {
          const e = a0 + 0.8;
          const v0 = pr.deck.length / 3;
          const ga = this.ground(ax, az), gb = this.ground(bx, bz); // the flat top (both edges at the centre's level)
          pr.deck.push(ax + nx * e, ga, az + nz * e, ax - nx * e, ga, az - nz * e, bx + nx * e, gb, bz + nz * e, bx - nx * e, gb, bz - nz * e);
          pr.deckIdx.push(v0, v0 + 2, v0 + 1, v0 + 1, v0 + 2, v0 + 3);
        }
        for (const sd of [1, -1]) {
          const ox = nx * sd, oz = nz * sd;
          const wa = [ax + ox * d, az + oz * d], wb = [bx + ox * d, bz + oz * d];
          const ta = this.ground(ax + ox * a0, az + oz * a0), tb = this.ground(bx + ox * a0, bz + oz * a0);
          const fa = this.ground(ax + ox * (d + 2), az + oz * (d + 2)) - 0.3, fb = this.ground(bx + ox * (d + 2), bz + oz * (d + 2)) - 0.3;
          if (ta - fa < 1.0 && tb - fb < 1.0) continue; // the median side (both carriageways up) / the foot of the ramp
          const pa = ta + 0.8, pb = tb + 0.8;
          const face = (y0a: number, y0b: number, y1a: number, y1b: number, off: number, c: THREE.Color): void => {
            const A = [wa[0] + ox * off, y0a, wa[1] + oz * off], B = [wb[0] + ox * off, y0b, wb[1] + oz * off];
            const C = [wb[0] + ox * off, y1b, wb[1] + oz * off], D = [wa[0] + ox * off, y1a, wa[1] + oz * off];
            pr.st.quad1(A, B, C, D, c);
            pr.st.quad1(D, C, B, A, c);
          };
          face(fa, fb, pa, pb, 0, RE_WALL); // the panel wall + parapet, outer face
          face(ta, tb, pa, pb, -0.25, PARAPET); // the parapet's inner face
          // RHD panel joints on the outer face (Roktim: "overpass gula aktu monojog diye design koro"): thin dark lines, vertical every ~1.5 m, horizontal every 1.5 m up the wall
          const jq = (u0: number, u1: number, h0: number, h1: number): void => {
            const X0 = wa[0] + (wb[0] - wa[0]) * u0 + ox * 0.02, Z0 = wa[1] + (wb[1] - wa[1]) * u0 + oz * 0.02;
            const X1 = wa[0] + (wb[0] - wa[0]) * u1 + ox * 0.02, Z1 = wa[1] + (wb[1] - wa[1]) * u1 + oz * 0.02;
            pr.st.quad1([X0, fa + (fb - fa) * u0 + h0, Z0], [X1, fa + (fb - fa) * u1 + h0, Z1], [X1, fa + (fb - fa) * u1 + h1, Z1], [X0, fa + (fb - fa) * u0 + h1, Z0], JOINT);
          };
          const wallH = Math.min(pa - fa, pb - fb);
          for (const u of [0, 0.5]) {
            const X0 = wa[0] + (wb[0] - wa[0]) * u + ox * 0.02, Z0 = wa[1] + (wb[1] - wa[1]) * u + oz * 0.02;
            const X1 = wa[0] + (wb[0] - wa[0]) * (u + 0.03) + ox * 0.02, Z1 = wa[1] + (wb[1] - wa[1]) * (u + 0.03) + oz * 0.02;
            const y0a = fa + (fb - fa) * u, y0b = fa + (fb - fa) * (u + 0.03), y1a = pa + (pb - pa) * u, y1b = pa + (pb - pa) * (u + 0.03);
            pr.st.quad1([X0, y0a, Z0], [X1, y0b, Z1], [X1, y1b, Z1], [X0, y1a, Z0], JOINT);
          }
          for (let h = 1.5; h < wallH - 0.6; h += 1.5) jq(0, 1, h, h + 0.04);
          // coping: a lip a hand wide on top of the parapet
          {
            const L0 = [wa[0] + ox * 0.12, pa, wa[1] + oz * 0.12], L1 = [wb[0] + ox * 0.12, pb, wb[1] + oz * 0.12];
            pr.st.quad1(L0, L1, [L1[0], pb + 0.12, L1[2]], [L0[0], pa + 0.12, L0[2]], CONCRETE);
            pr.st.quad1([L0[0], pa + 0.12, L0[2]], [L1[0], pb + 0.12, L1[2]], [wb[0] - ox * 0.25, pb + 0.12, wb[1] - oz * 0.25], [wa[0] - ox * 0.25, pa + 0.12, wa[1] - oz * 0.25], CONCRETE);
            pr.st.quad1([wa[0] - ox * 0.25, pa, wa[1] - oz * 0.25], [wb[0] - ox * 0.25, pb, wb[1] - oz * 0.25], [wb[0] - ox * 0.25, pb + 0.12, wb[1] - oz * 0.25], [wa[0] - ox * 0.25, pa + 0.12, wa[1] - oz * 0.25], CONCRETE);
          }
          const T0 = [wa[0], pa, wa[1]], T1 = [wb[0], pb, wb[1]], T2 = [wb[0] - ox * 0.25, pb, wb[1] - oz * 0.25], T3 = [wa[0] - ox * 0.25, pa, wa[1] - oz * 0.25];
          pr.st.quad1(T0, T1, T2, T3, PARAPET);
          pr.st.quad1(T3, T2, T1, T0, PARAPET);
          pr.walls.push([wa[0] - ox * 0.12, wa[1] - oz * 0.12, wb[0] - ox * 0.12, wb[1] - oz * 0.12, Math.min(fa, fb), Math.max(pa, pb) - Math.min(fa, fb)]);
          // the strip between the asphalt edge and the wall: a concrete slab at road level (drawn + driven on)
          const S0 = [ax + ox * (a0 + 0.2), ta + 0.02, az + oz * (a0 + 0.2)], S1 = [bx + ox * (a0 + 0.2), tb + 0.02, bz + oz * (a0 + 0.2)];
          const S2 = [wb[0] - ox * 0.25, tb + 0.02, wb[1] - oz * 0.25], S3 = [wa[0] - ox * 0.25, ta + 0.02, wa[1] - oz * 0.25];
          pr.st.quad1(S0, S1, S2, S3, SLAB);
          pr.st.quad1(S3, S2, S1, S0, SLAB);
          const v0 = pr.deck.length / 3;
          pr.deck.push(...S0, ...S1, ...S3, ...S2);
          pr.deckIdx.push(v0, v0 + 2, v0 + 1, v0 + 1, v0 + 2, v0 + 3);
        }
      }
    }
  }

  /**
   * WATER BRIDGE (Roktim 2026-12-05, reference photo): a concrete bridge over a river. Deck slab with a footpath each side, kerb, RED posts with
   * WHITE rails (the railing of the photo), street lamps (curved arm) every ~30 m, pier rows in the water (and cap beams), abutment walls at both ends,
   * a driving-surface collider and railing colliders. Every road that spans water gets it (OsmRoads.splitWaterBridges).
   */
  private waterBridge(L: OsmLine, pts: number[], hw: number, pr: Props): void {
    void L;
    const n = pts.length / 3;
    const W = hw + 1.3, DECK = 1.1, RH = 1.05; // half width incl. footpaths, slab thickness, railing height
    const tot = Math.hypot(pts[(n - 1) * 3] - pts[0], pts[(n - 1) * 3 + 2] - pts[2]);
    let sAcc = 0, lastPost = -9, lastPier = -99, lastLamp = -99;
    for (let k = 0; k + 1 < n; k++) {
      const ax = pts[k * 3], az = pts[k * 3 + 2], bx = pts[k * 3 + 3], bz = pts[k * 3 + 5];
      const len = Math.hypot(bx - ax, bz - az) || 1, tx = (bx - ax) / len, tz = (bz - az) / len, nx = -tz, nz = tx;
      const ya = pts[k * 3 + 1] + LIFT, yb = pts[k * 3 + 4] + LIFT;
      // driving surface collider (the terrain under the bridge is the river bed)
      const v0 = pr.deck.length / 3;
      pr.deck.push(ax + nx * W, ya, az + nz * W, ax - nx * W, ya, az - nz * W, bx + nx * W, yb, bz + nz * W, bx - nx * W, yb, bz - nz * W);
      pr.deckIdx.push(v0, v0 + 2, v0 + 1, v0 + 1, v0 + 2, v0 + 3);
      // footpath strips + kerb line (concrete), slab sides and underside
      for (const sd of [1, -1]) {
        const e0 = hw * sd, e1 = W * sd;
        pr.st.quad1([ax + nx * e0, ya + 0.12, az + nz * e0], [bx + nx * e0, yb + 0.12, bz + nz * e0], [bx + nx * e1, yb + 0.12, bz + nz * e1], [ax + nx * e1, ya + 0.12, az + nz * e1], sd > 0 ? BR_KERB : BR_KERB);
        pr.st.quad1([ax + nx * e0, ya, az + nz * e0], [bx + nx * e0, yb, bz + nz * e0], [bx + nx * e0, yb + 0.12, bz + nz * e0], [ax + nx * e0, ya + 0.12, az + nz * e0], BR_KERB);
        pr.st.quad1([ax + nx * e1, ya - DECK, az + nz * e1], [bx + nx * e1, yb - DECK, bz + nz * e1], [bx + nx * e1, yb, bz + nz * e1], [ax + nx * e1, ya, az + nz * e1], CONCRETE); // slab edge (outer)
        pr.st.quad1([bx + nx * e1, yb - DECK, bz + nz * e1], [ax + nx * e1, ya - DECK, az + nz * e1], [ax + nx * e1, ya, az + nz * e1], [bx + nx * e1, yb, bz + nz * e1], CONCRETE);
        // white top rail + lower rail between the posts, along the whole piece
        const rx = nx * (W - 0.12) * sd, rz = nz * (W - 0.12) * sd;
        for (const [h0, h1] of [[RH - 0.16, RH], [0.45, 0.58]] as const) {
          pr.st.quad1([ax + rx, ya + h0, az + rz], [bx + rx, yb + h0, bz + rz], [bx + rx, yb + h1, bz + rz], [ax + rx, ya + h1, az + rz], BR_WHITE);
          pr.st.quad1([bx + rx, yb + h0, bz + rz], [ax + rx, ya + h0, az + rz], [ax + rx, ya + h1, az + rz], [bx + rx, yb + h1, bz + rz], BR_WHITE);
        }
        pr.walls.push([ax + rx, az + rz, bx + rx, bz + rz, Math.min(ya, yb), RH]);
        // red posts every 2.5 m
        for (let s = Math.ceil((sAcc + 0.001) / 2.5) * 2.5; s < sAcc + len + 0.001; s += 2.5) {
          if (s - lastPost < 0.01 && sd > 0) continue;
          const u = (s - sAcc) / len, px = ax + (bx - ax) * u, pz = az + (bz - az) * u, py = ya + (yb - ya) * u;
          pr.st.box(px + rx, pz + rz, py, py + RH, 0.13, 0.13, tx, tz, BR_RED);
        }
      }
      lastPost = sAcc;
      const U = [[ax + nx * W, ya - DECK, az + nz * W], [bx + nx * W, yb - DECK, bz + nz * W], [bx - nx * W, yb - DECK, bz - nz * W], [ax - nx * W, ya - DECK, az - nz * W]];
      pr.st.quad1(U[0], U[1], U[2], U[3], CONCRETE);
      pr.st.quad1(U[3], U[2], U[1], U[0], CONCRETE);
      // piers: a row of 3 columns + cap beam every ~18 m wherever the river bed is clearly below the deck
      for (let s = Math.ceil((sAcc + 0.01) / 18) * 18; s < sAcc + len; s += 18) {
        if (s < 6 || s > tot - 6 || s - lastPier < 17) continue;
        const u = (s - sAcc) / len, px = ax + (bx - ax) * u, pz = az + (bz - az) * u, y1 = ya + (yb - ya) * u - DECK;
        lastPier = s;
        for (const o of [-W + 1.4, 0, W - 1.4]) {
          const qx = px + nx * o, qz = pz + nz * o, g = this.ground(qx, qz) - 0.8;
          if (y1 - g < 1.5) continue;
          pr.st.box(qx, qz, g, y1, 0.55, 0.55, tx, tz, PIER);
          pr.boxes.push([qx, qz, g, y1, 0.55, 0.55, tx, tz]);
        }
        pr.st.box(px, pz, y1 - 0.7, y1, W - 0.4, 0.7, tx, tz, CONCRETE); // cap beam
      }
      // street lamps every ~30 m on the left and right edge, alternating (pole, curved arm, lamp head)
      for (let s = Math.ceil((sAcc + 0.01) / 30) * 30; s < sAcc + len; s += 30) {
        if (s < 4 || s > tot - 4 || s - lastLamp < 29) continue;
        lastLamp = s;
        const u = (s - sAcc) / len, px = ax + (bx - ax) * u, pz = az + (bz - az) * u, py = ya + (yb - ya) * u;
        for (const sd of [1, -1]) {
          const qx = px + nx * (W - 0.35) * sd, qz = pz + nz * (W - 0.35) * sd;
          pr.st.box(qx, qz, py, py + 8.5, 0.09, 0.09, tx, tz, BR_LAMP);
          const ix = -nx * sd; const iz = -nz * sd; // toward the road
          pr.st.box(qx + ix * 1.1, qz + iz * 1.1, py + 8.4, py + 8.52, 0.06, 1.15, -iz, ix, BR_LAMP); // arm
          pr.st.box(qx + ix * 2.2, qz + iz * 2.2, py + 8.3, py + 8.42, 0.22, 0.38, -iz, ix, BR_WHITE); // lamp head
        }
      }
      sAcc += len;
    }
    // abutments: a concrete wall across the road at each end, from the ground up to the underside of the slab
    for (const [k, dir] of [[0, 1], [n - 1, -1]] as const) {
      const x = pts[k * 3], z = pts[k * 3 + 2], y = pts[k * 3 + 1] + LIFT;
      const k2 = k + dir, tx0 = pts[k2 * 3] - x, tz0 = pts[k2 * 3 + 2] - z, l = Math.hypot(tx0, tz0) || 1, tx = tx0 / l, tz = tz0 / l;
      const ax = x + tx * 0.6, az = z + tz * 0.6;
      const g = Math.min(this.ground(ax - tz * W, az + tx * W), this.ground(ax + tz * W, az - tx * W), this.ground(ax, az)) - 0.5;
      pr.st.box(ax, az, g, y - DECK + 0.1, W + 0.3, 0.6, tx, tz, RE_WALL);
    }
  }

  /**
   * ROAD OVERPASS (Shimabari; Roktim 2026-12-06: "overpass gula aktu monojog diye design koro"): the highway bridge over a road.
   * Deck slab on a deep edge beam + 4 girders under it, a cap beam on every pier row (piers about every 18 m, never on the road below),
   * concrete parapet with a steel pipe railing on the outer edge, ONE shared concrete median barrier (with street light poles) where two
   * carriageways run side by side, and an abutment wall at both ends.
   */
  private overpass(L: OsmLine, pts: number[], hw: number, pr: Props): void {
    void L;
    const n = pts.length / 3;
    const W = hw + 0.5, DECK = 1.6, SLAB_T = 0.45, PIER_STEP = 18;
    const tot = Math.hypot(pts[(n - 1) * 3] - pts[0], pts[(n - 1) * 3 + 2] - pts[2]);
    // the overpass this piece belongs to: its direction decides which of two side-by-side carriageways draws the shared median barrier
    const cmx = (pts[0] + pts[(n - 1) * 3]) / 2, cmz = (pts[2] + pts[(n - 1) * 3 + 2]) / 2;
    let ov: readonly number[] | null = null, bd = 1e9;
    for (const o of BOGURA_OVERPASSES) { const d = Math.hypot(cmx - o[0], cmz - o[1]); if (d < bd) { bd = d; ov = o; } }
    let sAcc = 0, lastPier = 0;
    for (let k = 0; k + 1 < n; k++) {
      const ax = pts[k * 3], az = pts[k * 3 + 2], bx = pts[k * 3 + 3], bz = pts[k * 3 + 5];
      const len = Math.hypot(bx - ax, bz - az) || 1, tx = (bx - ax) / len, tz = (bz - az) / len, nx = -tz, nz = tx;
      const ya = pts[k * 3 + 1] + LIFT, yb = pts[k * 3 + 4] + LIFT;
      const mxk = (ax + bx) / 2, mzk = (az + bz) / 2;
      // driving surface collider
      const v0 = pr.deck.length / 3;
      pr.deck.push(ax + nx * W, ya, az + nz * W, ax - nx * W, ya, az - nz * W, bx + nx * W, yb, bz + nz * W, bx - nx * W, yb, bz - nz * W);
      pr.deckIdx.push(v0, v0 + 2, v0 + 1, v0 + 1, v0 + 2, v0 + 3);
      for (const sd of [1, -1]) {
        // another carriageway lies right beside this deck edge (the median side of a divided highway)
        const inner = !!this.net?.onAsphalt(mxk + nx * sd * (W + 0.8), mzk + nz * sd * (W + 0.8), 0);
        const ex = nx * W * sd, ez = nz * W * sd, ix = nx * (W - 0.3) * sd, iz = nz * (W - 0.3) * sd;
        if (inner) {
          // ONE median barrier for the two decks (drawn by the carriageway that runs along the overpass direction), 0.95 m concrete with a flat top
          if (!ov || tx * ov[2] + tz * ov[3] > 0) {
            const bw = 0.3;
            pr.st.box(ax + (bx - ax) / 2 + ex, az + (bz - az) / 2 + ez, Math.min(ya, yb), Math.max(ya, yb) + 0.95, bw, len / 2, tx, tz, PARAPET);
            const y0b = ya + 0.95, y1b = yb + 0.95;
            pr.st.quad1([ax + ex + nx * bw, y0b, az + ez + nz * bw], [bx + ex + nx * bw, y1b, bz + ez + nz * bw], [bx + ex - nx * bw, y1b, bz + ez - nz * bw], [ax + ex - nx * bw, y0b, az + ez - nz * bw], PARAPET);
            pr.walls.push([ax + ex, az + ez, bx + ex, bz + ez, Math.min(ya, yb) - 0.2, 1.15]);
            // street light poles on the median barrier every ~30 m: a pole with a double arm and two lamp heads
            for (let s = Math.ceil((sAcc + 0.01) / 30) * 30; s < sAcc + len; s += 30) {
              if (s < 6 || s > tot - 6) continue;
              const u = (s - sAcc) / len, px = ax + (bx - ax) * u + ex, pz = az + (bz - az) * u + ez, py = ya + (yb - ya) * u + 0.95;
              pr.st.box(px, pz, py, py + 9, 0.09, 0.09, tx, tz, STEEL_DARK);
              pr.st.box(px, pz, py + 8.85, py + 9.0, 1.7, 0.05, tx, tz, STEEL_DARK);
              for (const o of [-1.7, 1.7]) pr.st.box(px + nx * o, pz + nz * o, py + 8.7, py + 8.85, 0.28, 0.14, tx, tz, STEEL);
            }
          }
        } else {
          pr.st.quad1([ax + ex, ya, az + ez], [bx + ex, yb, bz + ez], [bx + ex, yb + 0.9, bz + ez], [ax + ex, ya + 0.9, az + ez], PARAPET);
          pr.st.quad1([ax + ex, ya + 0.9, az + ez], [bx + ex, yb + 0.9, bz + ez], [bx + ix, yb + 0.9, bz + iz], [ax + ix, ya + 0.9, az + iz], PARAPET);
          pr.st.quad1([ax + ix, ya, az + iz], [bx + ix, yb, bz + iz], [bx + ix, yb + 0.9, bz + iz], [ax + ix, ya + 0.9, az + iz], PARAPET);
          pr.walls.push([ax + ex - nx * 0.15 * sd, az + ez - nz * 0.15 * sd, bx + ex - nx * 0.15 * sd, bz + ez - nz * 0.15 * sd, Math.min(ya, yb) - 0.2, 1.15]);
          // steel pipe railing on the parapet: two rails and a post about every 3 m
          const rx = nx * (W - 0.15) * sd, rz = nz * (W - 0.15) * sd;
          for (const [h0, h1] of [[1.2, 1.26], [1.5, 1.56]]) {
            pr.st.quad1([ax + rx, ya + h0, az + rz], [bx + rx, yb + h0, bz + rz], [bx + rx, yb + h1, bz + rz], [ax + rx, ya + h1, az + rz], STEEL);
          }
          const np = Math.max(1, Math.round(len / 3));
          for (let q = 0; q < np; q++) {
            const u = q / np, px = ax + (bx - ax) * u + rx, pz = az + (bz - az) * u + rz, py = ya + (yb - ya) * u;
            pr.st.box(px, pz, py + 0.9, py + 1.56, 0.04, 0.04, tx, tz, STEEL);
          }
          pr.st.quad1([ax + ex, ya - DECK, az + ez], [bx + ex, yb - DECK, bz + ez], [bx + ex, yb, bz + ez], [ax + ex, ya, az + ez], CONCRETE); // deep edge beam (fascia)
        }
      }
      // underside of the slab (seen from the road below) and four girders along the span under it
      const ux = ya - SLAB_T, uy = yb - SLAB_T;
      const U = [[ax + nx * W, ux, az + nz * W], [bx + nx * W, uy, bz + nz * W], [bx - nx * W, uy, bz - nz * W], [ax - nx * W, ux, az - nz * W]];
      pr.st.quad1(U[0], U[1], U[2], U[3], CONCRETE);
      pr.st.quad1(U[3], U[2], U[1], U[0], CONCRETE);
      for (const o of [-0.75 * W, -0.25 * W, 0.25 * W, 0.75 * W]) {
        pr.st.box(mxk + nx * o, mzk + nz * o, (ya + yb) / 2 - DECK, (ux + uy) / 2, 0.24, len / 2, tx, tz, CONCRETE);
      }
      // CC FLOOR UNDER THE BRIDGE (Roktim 2026-12-06: "bridge er nicher serface CC dhalai"): the ground under the deck (and 0.4 m beyond each edge) is cast concrete;
      // the ground there is the flat overpass pad (BoguraTerrain), so a thin slab 1.2 cm over it neither sinks nor floats; the road below lies on top of it
      {
        const E = W + 0.4;
        const pt = (px: number, pz: number): number[] => [px, this.ground(px, pz) + 0.012, pz];
        const A = pt(ax + nx * E, az + nz * E), B = pt(ax - nx * E, az - nz * E), C = pt(bx - nx * E, bz - nz * E), D = pt(bx + nx * E, bz + nz * E);
        if (Math.max(A[1], B[1], C[1], D[1]) < Math.min(ya, yb) - 2) { // not on a ramp, where the ground IS the raised road top
          pr.st.quad1(A, D, C, B, CC_UNDER);
          pr.st.quad1(B, C, D, A, CC_UNDER);
        }
      }
      // piers: a row of columns under a cap beam about every PIER_STEP m, not on the road below
      for (let s = Math.ceil((sAcc + 0.01) / PIER_STEP) * PIER_STEP; s < sAcc + len; s += PIER_STEP) {
        if (s < 3 || s > tot - 3 || s - lastPier < PIER_STEP - 0.5) continue;
        const u = (s - sAcc) / len, px = ax + (bx - ax) * u, pz = az + (bz - az) * u, y1 = ya + (yb - ya) * u - DECK;
        let clear = true;
        for (const o of [-W + 1, 0, W - 1]) if (this.net?.onAsphalt(px + nx * o, pz + nz * o, 1.5)) clear = false;
        if (!clear) continue;
        lastPier = s;
        for (const o of [-W + 1.4, 0, W - 1.4]) {
          const qx = px + nx * o, qz = pz + nz * o, g = this.ground(qx, qz) - 0.3;
          if (y1 - 0.7 - g < 1) continue;
          pr.st.box(qx, qz, g, y1 - 0.7, 0.5, 0.5, tx, tz, PIER);
          pr.boxes.push([qx, qz, g, y1 - 0.7, 0.5, 0.5, tx, tz]);
        }
        pr.st.box(px, pz, y1 - 0.7, y1, W - 0.3, 0.6, tx, tz, CONCRETE); // pier cap beam across the deck
        pr.st.quad1([px + nx * (W - 0.3) - tx * 0.6, y1 - 0.7, pz + nz * (W - 0.3) - tz * 0.6], [px + nx * (W - 0.3) + tx * 0.6, y1 - 0.7, pz + nz * (W - 0.3) + tz * 0.6], [px - nx * (W - 0.3) + tx * 0.6, y1 - 0.7, pz - nz * (W - 0.3) + tz * 0.6], [px - nx * (W - 0.3) - tx * 0.6, y1 - 0.7, pz - nz * (W - 0.3) - tz * 0.6], CONCRETE);
      }
      sAcc += len;
    }
    // abutment walls at both ends: the approach embankment ends in a vertical concrete wall
    for (const [k, dir] of [[0, 1], [n - 1, -1]] as const) {
      const x = pts[k * 3], z = pts[k * 3 + 2], y = pts[k * 3 + 1] + LIFT;
      const k2 = k + dir, tx0 = pts[k2 * 3] - x, tz0 = pts[k2 * 3 + 2] - z, l = Math.hypot(tx0, tz0) || 1, tx = tx0 / l, tz = tz0 / l;
      const ax = x + tx * 0.6, az = z + tz * 0.6;
      const g = Math.min(this.ground(ax - tz * W, az + tx * W), this.ground(ax + tz * W, az - tx * W), this.ground(ax + tx * 4, az + tz * 4)) - 0.5;
      pr.st.box(ax, az, g, y - DECK + 0.1, W + 2, 0.6, tx, tz, RE_WALL);
    }
  }

  /** The ribbons (and props) of one stretch of a line, pts = x, y, z ... */
  private surface(b: Builder, L: OsmLine, pts: number[], bb: Builder, pr: Props): void {
    const hw = L.w / 2;
    // kacha earth roads (Roktim: "real mati road kisu jaigai"): hand-drawn earth roads, every track on a char, and about a third of the
    // small unnamed village roads out in the fields (fixed per line)
    if ((L.surf === 'earth' || isKacha(L)) && this.earthB) {
      // earth (kacha) road: soft dusty edges fading into the ground, then the rutted track itself
      b.ribbon(pts, hw + 0.9, 0, EARTH_EDGE, -0.012);
      this.earthB.ribbon(pts, hw, 0, EARTH, 0.02, 0, 4);
      return;
    }
    if (L.surf === 'rcc' || L.surf === 'earth') {
      // hand-drawn concrete (RCC) road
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
    this.asphalt(b, bb, L, pts, hw, pr);
  }

  /**
   * The asphalt roads, by kind (Roktim's street-view photos, 2026-12-04):
   *  - DIVIDED HIGHWAY (two parallel carriageways, Dhaka - Bogura): dark asphalt, solid white edge lines, dashed lane line, black / white
   *    painted kerb blocks and a steel guardrail between parallel carriageways (and service lanes)
   *  - CITY DIVIDED ROAD (Banani - Satmatha - Matidali, College / Santahar Road): red / white median kerb, planted median, raised footpaths
   *  - 2-LANE HIGHWAY (Bogura - Natore, Rajshahi road): solid white edges, dashed centre, wide earth shoulders
   *  - zila / upazila road: white edges + dashed centre on the wider ones, grey worn asphalt, grass verges
   *  - union / village road: narrow, worn and dusty; some are herringbone brick (HBB), RCC or earth
   *  - town street: grey asphalt, dusty edges, no lines
   */
  private asphalt(b: Builder, bb: Builder, L: OsmLine, pts: number[], hw: number, pr: Props): void {
    const n = pts.length / 3;
    const town = L.town === true;
    const twin = L.c === 0 && !L.bridge && (oneway(L) !== 0 || (L.real === true && L.div === true)); // a real carriageway is always one of a pair
    const city = twin && L.name !== null && CITY_ROADS.has(L.name);
    const rnd = hash01(Math.round(L.p[0] * 3), Math.round(L.p[1] * 3));
    const dy = (3 - L.c) * 0.012;
    const big = L.c === 0;
    const village = L.c === 2 && !town;
    // village surfaces: worn asphalt, HBB brick, RCC, earth (fixed per line)
    void rnd; void village; void bb; // 2026-12-04 (Roktim): village roads are GOOD asphalt too (brick / RCC / earth only where drawn by hand in a KML)
    const col = big ? (twin ? ASPH_HWY : ASPH_MAIN) : L.c === 1 ? ASPH_ZILA : town ? ASPH_TOWN : ASPH_WORN;
    // a numbered REAL road: the asphalt, shoulders and paint are the EVCity ribbon (BoguraRoadNet); only the kerbs, rails, median and footpaths are built here
    if (!L.real) {
      // shoulders / verges
      const sh = town ? 0.4 : big ? 1.6 : L.c === 1 ? 1.1 : 0.7;
      b.ribbon(pts, hw + sh, 0, big && !town ? SHOULDER_HWY : VERGE, -0.012);
      b.ribbon(pts, hw, 0, col, dy);
      // markings
      const edge = (off: number): void => { b.ribbon(pts, 0.075, off, WHITE, dy + 0.015); b.ribbon(pts, 0.075, -off, WHITE, dy + 0.015); };
      if (twin) {
        edge(hw - 0.3);
        b.ribbon(pts, 0.075, 0, WHITE, dy + 0.015, 3); // lane line of the 2-lane carriageway
      } else if (big && !town) {
        edge(hw - 0.3);
        b.ribbon(pts, 0.07, 0, WHITE, dy + 0.015, 3);
      } else if (L.c === 1 && L.w >= 4.4 && !town) {
        edge(hw - 0.25);
        b.ribbon(pts, 0.065, 0, WHITE, dy + 0.015, 2.5);
      } else if (big || (L.c === 1 && L.w >= 5)) {
        b.ribbon(pts, 0.065, 0, WHITE, dy + 0.015, 3); // town: a dashed centre line only
      }
      // dusty / worn edges on the smaller roads and in town
      if (town && !big) { b.ribbon(pts, 0.25, hw - 0.12, DUST, dy + 0.008); b.ribbon(pts, 0.25, -(hw - 0.12), DUST, dy + 0.008); } // a little town dust at the kerb
      if (!big && !town && L.w >= 3.6) edge(hw - 0.2); // union / village asphalt: thin white edge lines (LGED)
    }
    if (!twin) {
      if (L.real && L.sl && !L.bridge && !L.fly) this.serviceKerb(L, pts, hw, pr);
      if (hasFootpath(L)) this.footpaths(b, L, pts, hw, [1, -1], pr); // a city road: its shoulder is a footpath (a highway keeps its gravel shoulder)
      return;
    }
    // ---- divided roads: what stands between this carriageway and the parallel one, piece by piece
    for (const side of [1, -1]) {
      let k = 0;
      while (k + 1 < n) {
        const ax = pts[k * 3], az = pts[k * 3 + 2], bx = pts[k * 3 + 3], bz = pts[k * 3 + 5];
        const len = Math.hypot(bx - ax, bz - az) || 1, tx = (bx - ax) / len, tz = (bz - az) / len;
        const g = parallelGap(L, (ax + bx) / 2, (az + bz) / 2, tx, tz, side);
        const nx = -tz * side, nz = tx * side;
        // a side road / crossing / U-turn joins here: no kerb, rail or footpath across it
        const open = crossingNear(L, (ax + bx) / 2, (az + bz) / 2, 13, tx, tz);
        if (!g) {
          if (city && !open) this.footpathPiece(b, ax, az, bx, bz, nx, nz, hw, pr, L);
          // the service lane outside a highway carriageway: kerb blocks at the carriageway edge, a guardrail on the separator
          const sv = !city && !open && !flyBeside((ax + bx) / 2, (az + bz) / 2, nx, nz, 0, 10) ? serviceLane(L, (ax + bx) / 2, (az + bz) / 2, tx, tz, side) : null;
          if (sv && L.real) {
            // Roktim's highway photo: no kerb blocks; the W-beam guardrail stands at the outer edge of the paved shoulder, the grass gap lies beyond it, then the service lane
            this.rail(pr, ax, az, bx, bz, nx * (hw + 2.7), nz * (hw + 2.7));
          } else if (L.real && L.div === true && !town && !open && !isOverpass(ax, az, bx, bz) && !flyBeside((ax + bx) / 2, (az + bz) / 2, nx, nz, 0, 10)) {
            this.rail(pr, ax, az, bx, bz, nx * (hw + 2.7), nz * (hw + 2.7)); // no service lane here: the guardrail still stands at the edge of the paved shoulder
          } else if (sv) {
            this.kerbRow(pr, ax, az, bx, bz, nx * (hw + 0.35), nz * (hw + 0.35), 1.25, [0, 1], 1);
            this.rail(pr, ax, az, bx, bz, nx * (hw + 1.45), nz * (hw + 1.45)); // on the top edge of the embankment, above the lower service lane
          }
          k++;
          continue;
        }
        if (open || flyBeside((ax + bx) / 2, (az + bz) / 2, nx, nz, 0, 10)) { k++; continue; } // under / beside a bazar flyover: the flyover's own walls
        const winner = L.p[0] < g.L.p[0] || (L.p[0] === g.L.p[0] && L.p[1] < g.L.p[1]);
        const gap = g.d;
        if (city) {
          // red / white painted median kerb, the median planted (trees: RoadsideTrees.ts)
          if (gap >= 2 * hw + 0.9) {
            this.kerbRow(pr, ax, az, bx, bz, nx * (hw + 0.2), nz * (hw + 0.2), 1.0, [2, 3], 0.8);
            const m0 = hw + 0.35, m1 = gap / 2;
            this.flat(b, ax, az, bx, bz, nx, nz, m0, m1, 0.2, MEDIAN);
          } else if (winner && gap >= 2 * hw - 0.2) this.kerbRow(pr, ax, az, bx, bz, nx * gap / 2, nz * gap / 2, 1.0, [2, 3], 0.8);
        } else if (L.real && L.div) {
          // REAL DIVIDED HIGHWAY (Roktim's N4 / N5 photos): a black / white kerb along the median edge of each carriageway, grass between
          // (road shader), a steel guardrail down the middle
          const me = gap / 2 - (L.asph !== undefined ? Math.max(0.3, gap / 2 - L.asph) : 0.5); // the median edge from this line
          this.kerbRow(pr, ax, az, bx, bz, nx * (me + 0.15), nz * (me + 0.15), 1.0, [0, 1], 0.9);
          if (winner) this.rail(pr, ax, az, bx, bz, nx * gap / 2, nz * gap / 2);
        } else if (gap >= 2 * hw + 2.2) {
          // highway: black / white kerb blocks at the edge, a steel guardrail in the middle of the gap
          this.kerbRow(pr, ax, az, bx, bz, nx * (hw + 0.45), nz * (hw + 0.45), 1.25, [0, 1], 1);
          if (winner) this.rail(pr, ax, az, bx, bz, nx * gap / 2, nz * gap / 2);
        } else if (winner && gap >= 2 * hw + 0.3) this.kerbRow(pr, ax, az, bx, bz, nx * gap / 2, nz * gap / 2, 1.25, [0, 1], 1);
        k++;
      }
    }
  }

  /**
   * Roktim's highway photo: a low kerb along the OUTER edge of a service lane (the side away from the highway), none across a side road mouth or an overpass.
   */
  private serviceKerb(L: OsmLine, pts: number[], hw: number, pr: Props): void {
    const n = pts.length / 3;
    const e = (L.asph ?? hw) + 0.1;
    for (let k = 0; k + 1 < n; k++) {
      const ax = pts[k * 3], az = pts[k * 3 + 2], bx = pts[k * 3 + 3], bz = pts[k * 3 + 5];
      const len = Math.hypot(bx - ax, bz - az) || 1, tx = (bx - ax) / len, tz = (bz - az) / len;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      if (isOverpass(ax, az, bx, bz)) continue;
      const g1 = parallelGap(L, mx, mz, tx, tz, 1), g2 = parallelGap(L, mx, mz, tx, tz, -1);
      if (!g1 === !g2) continue; // the highway must lie on exactly one side
      const side = g1 ? -1 : 1;
      if (crossingNear(L, mx, mz, 13, tx, tz)) continue;
      this.kerbRow(pr, ax, az, bx, bz, -tz * side * e, tx * side * e, 2.5, [0, 1], 0.5);
    }
  }

  /** A row of kerb blocks along a piece, shifted by (ox, oz); colours alternate from `cols`; `tall` scales the height. Solid. */
  private kerbRow(pr: Props, ax: number, az: number, bx: number, bz: number, ox: number, oz: number, step: number, cols: number[], tall: number): void {
    const len = Math.hypot(bx - ax, bz - az);
    const yaw = Math.atan2(bx - ax, bz - az) + Math.PI / 2;
    const cnt = Math.max(1, Math.floor(len / step));
    for (let i = 0; i < cnt; i++) {
      const u = (i + 0.5) / cnt;
      const x = ax + (bx - ax) * u + ox, z = az + (bz - az) * u + oz;
      pr.kerb.push(x, this.ground(x, z) + LIFT, z, yaw, tall);
      pr.kerbCol.push(cols[(Math.floor((x + z) / step) & 1)]);
    }
    const y = Math.min(this.ground(ax + ox, az + oz), this.ground(bx + ox, bz + oz)) + LIFT - 0.05;
    pr.walls.push([ax + ox, az + oz, bx + ox, bz + oz, y, 0.32 * tall + 0.05]);
  }

  /** W-beam steel guardrail along a piece (posts every 4 m, the beam at 0.55 - 0.85 m). Solid. */
  private rail(pr: Props, ax: number, az: number, bx: number, bz: number, ox: number, oz: number): void {
    const x0 = ax + ox, z0 = az + oz, x1 = bx + ox, z1 = bz + oz;
    const y0 = this.ground(x0, z0), y1 = this.ground(x1, z1);
    pr.rails.quad([x0, y0 + 0.55, z0], [x1, y1 + 0.55, z1], [x1, y1 + 0.87, z1], [x0, y0 + 0.87, z0], STEEL);
    pr.rails.quad([x0, y0 + 0.7, z0], [x1, y1 + 0.7, z1], [x1, y1 + 0.72, z1], [x0, y0 + 0.72, z0], STEEL_DARK);
    const len = Math.hypot(x1 - x0, z1 - z0);
    const cnt = Math.max(1, Math.round(len / 4));
    for (let i = 0; i < cnt; i++) {
      const u = i / cnt;
      const x = x0 + (x1 - x0) * u, z = z0 + (z1 - z0) * u;
      pr.post.push(x, this.ground(x, z), z);
    }
    pr.walls.push([x0, z0, x1, z1, Math.min(y0, y1), 0.95]);
  }

  /** A flat strip beside the road from offset m0 to m1 (along the normal), raised by `up`. */
  private flat(b: Builder, ax: number, az: number, bx: number, bz: number, nx: number, nz: number, m0: number, m1: number, up: number, color: THREE.Color): void {
    if (m1 <= m0) return;
    const P = (x: number, z: number, m: number): number[] => { const X = x + nx * m, Z = z + nz * m; return [X, this.ground(X, Z) + LIFT + up, Z]; };
    b.quad(P(ax, az, m0), P(bx, bz, m0), P(bx, bz, m1), P(ax, az, m1), color);
  }

  /**
   * BAZAR FLYOVER lane (tools/make_bogura_highway.py): it leaves the at-grade road FLY.FORK m from the end, climbs a ramp on a reinforced earth
   * wall (low part) and piers (high part) and stays TOP m up over the bazar. Deck: asphalt with edge + lane lines, concrete parapets, fascia;
   * the deck surface is a trimesh collider, parapets / walls / piers are solid.
   */
  private flyover(b: Builder, L: OsmLine, pts: number[], hw: number, pr: Props): void {
    const n = pts.length / 3, f = L.fly!;
    const s: number[] = [0];
    for (let k = 1; k < n; k++) s.push(s[k - 1] + Math.hypot(pts[k * 3] - pts[k * 3 - 3], pts[k * 3 + 2] - pts[k * 3 - 1]));
    const sAt = (k: number): number => f.s0 + s[k];
    const eAt = (k: number): number => Math.min(sAt(k), f.len - sAt(k));
    // the middle joint of the two pieces and the ground there; the toe (where the ramp starts) and the ground there
    const atStart = f.s0 > 0; // piece 2 starts at the joint
    const kJ = atStart ? 0 : n - 1;
    const gJ = pts[kJ * 3 + 1], eJ = eAt(kJ);
    let gT = pts[(atStart ? n - 1 : 0) * 3 + 1];
    for (let k = 0; k + 1 < n; k++) {
      const e0 = eAt(k), e1 = eAt(k + 1);
      if ((e0 - FLY.FORK) * (e1 - FLY.FORK) <= 0 && e0 !== e1) { const u = (FLY.FORK - e0) / (e1 - e0); gT = pts[k * 3 + 1] + (pts[k * 3 + 4] - pts[k * 3 + 1]) * u; break; }
    }
    const ys: number[] = [], up: number[] = [];
    for (let k = 0; k < n; k++) {
      const e = eAt(k), g = pts[k * 3 + 1];
      if (e <= FLY.FORK) { ys.push(g); up.push(0); continue; }
      const t = Math.min(1, (e - FLY.FORK) / Math.max(1, eJ - FLY.FORK));
      const y = Math.max(g, gT + (gJ - gT) * t + flyLift(e)); // never under the ground (the ramp foot lies on the road embankment)
      ys.push(y); up.push(y - g);
    }
    const dpts = pts.slice();
    for (let k = 0; k < n; k++) dpts[k * 3 + 1] = ys[k];
    // surface + markings (dark highway asphalt)
    const dy = 0.036;
    b.ribbon(dpts, hw + 0.5, 0, SHOULDER_HWY, -0.012);
    b.ribbon(dpts, hw, 0, ASPH_HWY, dy);
    b.ribbon(dpts, 0.075, hw - 0.3, WHITE, dy + 0.015); b.ribbon(dpts, 0.075, -(hw - 0.3), WHITE, dy + 0.015);
    b.ribbon(dpts, 0.075, 0, WHITE, dy + 0.015, 3);
    // structure, piece by piece where the deck is up
    const W = hw + 0.5; // deck half width (parapets on the edge)
    let lastPier = -1e9;
    for (let k = 0; k + 1 < n; k++) {
      if (up[k] < 0.05 && up[k + 1] < 0.05) continue;
      const ax = pts[k * 3], az = pts[k * 3 + 2], bx = pts[k * 3 + 3], bz = pts[k * 3 + 5];
      const len = Math.hypot(bx - ax, bz - az) || 1, tx = (bx - ax) / len, tz = (bz - az) / len, nx = -tz, nz = tx;
      const ya = ys[k] + LIFT, yb = ys[k + 1] + LIFT, ga = pts[k * 3 + 1] - 0.3, gb = pts[k * 3 + 4] - 0.3;
      // deck collider: the driving surface
      const v0 = pr.deck.length / 3;
      pr.deck.push(ax + nx * W, ya, az + nz * W, ax - nx * W, ya, az - nz * W, bx + nx * W, yb, bz + nz * W, bx - nx * W, yb, bz - nz * W);
      pr.deckIdx.push(v0, v0 + 2, v0 + 1, v0 + 1, v0 + 2, v0 + 3);
      for (const sd of [1, -1]) {
        const ex = nx * W * sd, ez = nz * W * sd, ix = nx * (W - 0.3) * sd, iz = nz * (W - 0.3) * sd;
        // parapet (0.9 m concrete): outer face, top, inner face
        pr.st.quad1([ax + ex, ya, az + ez], [bx + ex, yb, bz + ez], [bx + ex, yb + 0.9, bz + ez], [ax + ex, ya + 0.9, az + ez], PARAPET);
        pr.st.quad1([ax + ex, ya + 0.9, az + ez], [bx + ex, yb + 0.9, bz + ez], [bx + ix, yb + 0.9, bz + iz], [ax + ix, ya + 0.9, az + iz], PARAPET);
        pr.st.quad1([ax + ix, ya, az + iz], [bx + ix, yb, bz + iz], [bx + ix, yb + 0.9, bz + iz], [ax + ix, ya + 0.9, az + iz], PARAPET);
        pr.walls.push([ax + ex - nx * 0.15 * sd, az + ez - nz * 0.15 * sd, bx + ex - nx * 0.15 * sd, bz + ez - nz * 0.15 * sd, Math.min(ya, yb) - 0.2, 1.15]);
        const low = Math.max(up[k], up[k + 1]) < 3.6;
        if (low) {
          // reinforced earth wall down to the ground (the ramp is filled)
          pr.st.quad1([ax + ex, ga, az + ez], [bx + ex, gb, bz + ez], [bx + ex, yb, bz + ez], [ax + ex, ya, az + ez], RE_WALL);
          pr.walls.push([ax + ex, az + ez, bx + ex, bz + ez, Math.min(ga, gb), Math.max(ya, yb) - Math.min(ga, gb)]);
        } else {
          // the deck slab edge (fascia)
          pr.st.quad1([ax + ex, ya - FLY.DECK, az + ez], [bx + ex, yb - FLY.DECK, bz + ez], [bx + ex, yb, bz + ez], [ax + ex, ya, az + ez], CONCRETE);
        }
      }
      const low = Math.max(up[k], up[k + 1]) < 3.6;
      if (low) {
        // fill between the walls (seen from the gap between the two flyovers) and no underside
        continue;
      }
      // underside of the slab
      pr.st.quad1([ax + nx * W, ya - FLY.DECK, az + nz * W], [bx + nx * W, yb - FLY.DECK, bz + nz * W], [bx - nx * W, yb - FLY.DECK, bz - nz * W], [ax - nx * W, ya - FLY.DECK, az - nz * W], CONCRETE);
      // piers every ~25 m along the whole flyover (by position along it, so both pieces agree)
      const sp = sAt(k);
      if (Math.floor(sp / 25) !== Math.floor(lastPier / 25) && sp - lastPier > 12) {
        lastPier = sp;
        const y1 = ya - FLY.DECK;
        pr.st.box(ax, az, ga, y1, 0.8, 0.8, tx, tz, PIER);
        pr.st.box(ax, az, y1 - 0.7, y1, W - 0.6, 0.9, tx, tz, CONCRETE); // pier cap
        pr.boxes.push([ax, az, ga, y1, 0.8, 0.8, tx, tz]);
      }
    }
  }

  /** Raised concrete footpath (2 m, kerb 18 cm) along both sides of a town main road. */
  private footpaths(b: Builder, L: OsmLine, pts: number[], hw: number, sides: number[], pr: Props): void {
    const n = pts.length / 3;
    for (const side of sides) for (let k = 0; k + 1 < n; k++) {
      const ax = pts[k * 3], az = pts[k * 3 + 2], bx = pts[k * 3 + 3], bz = pts[k * 3 + 5];
      const len = Math.hypot(bx - ax, bz - az) || 1, tx = (bx - ax) / len, tz = (bz - az) / len;
      this.footpathPiece(b, ax, az, bx, bz, -tz * side, tx * side, hw, pr, L);
    }
  }
  private footpathPiece(b: Builder, ax: number, az: number, bx: number, bz: number, nx: number, nz: number, hw: number, pr: Props, L?: OsmLine): void {
    void pr;
    // from the real asphalt edge (EVCity ribbon) out; laid on the ground every <= 2 m like the road ribbon (the ground under it is the road's
    // own level ground, RoadLift), so it neither floats nor sinks between the line's points
    const k0 = L ? footInner(L) : hw + 0.05, k1 = k0 + FOOT_W;
    const P = (x: number, z: number, m: number, up: number): number[] => { const X = x + nx * m, Z = z + nz * m; return [X, this.ground(X, Z) + LIFT + up, Z]; };
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2));
    // PHONE PERF (2026-12-08): the 2 m pieces of a run (no side street in between) whose ground stays on a straight slope (within 2 cm) are
    // drawn as ONE piece, and each face is drawn only from the side it is seen from (top: from above, kerb face: from the road). Same footpath,
    // about 8x fewer triangles (the footpaths were ~3 M of the ~7 M triangles on a phone).
    const km = (k0 + k1) / 2;
    const X = (s: number): number => ax + ((bx - ax) * s) / n, Z = (s: number): number => az + ((bz - az) * s) / n;
    const gIn: number[] = [], gOut: number[] = [];
    for (let s = 0; s <= n; s++) { gIn.push(this.ground(X(s) + nx * k0, Z(s) + nz * k0)); gOut.push(this.ground(X(s) + nx * k1, Z(s) + nz * k1)); }
    const straight = (a: number, e: number): boolean => {
      for (let s = a + 1; s < e; s++) {
        const u = (s - a) / (e - a);
        if (Math.abs(gIn[s] - (gIn[a] + (gIn[e] - gIn[a]) * u)) > 0.02 || Math.abs(gOut[s] - (gOut[a] + (gOut[e] - gOut[a]) * u)) > 0.02) return false;
      }
      return true;
    };
    const piece = (a: number, e: number): void => {
      const x0 = X(a), z0 = Z(a), x1 = X(e), z1 = Z(e);
      const Pi = (x: number, z: number, g: number, up: number): number[] => [x + nx * k0, g + LIFT + up, z + nz * k0];
      const Po = (x: number, z: number, g: number, up: number): number[] => [x + nx * k1, g + LIFT + up, z + nz * k1];
      b.quadFacing(Pi(x0, z0, gIn[a], 0), Pi(x1, z1, gIn[e], 0), Pi(x1, z1, gIn[e], 0.18), Pi(x0, z0, gIn[a], 0.18), KERB_FACE, -nx, 0, -nz);
      b.quadFacing(Pi(x0, z0, gIn[a], 0.18), Pi(x1, z1, gIn[e], 0.18), Po(x1, z1, gOut[e], 0.18), Po(x0, z0, gOut[a], 0.18), FOOTPATH, 0, 1, 0);
    };
    void P;
    let run = -1;
    for (let s = 0; s <= n; s++) {
      // no footpath across the mouth of a side street: the middle of the strip lies on another road's asphalt (or a junction pad)
      const skip = s === n || !!this.net?.onAsphalt((X(s) + X(s + 1)) / 2 + nx * km, (Z(s) + Z(s + 1)) / 2 + nz * km, 0.2);
      if (!skip) { if (run < 0) run = s; continue; }
      if (run >= 0) {
        // the run [run, s): pieces from point run to point s, joined while the ground stays straight
        let a = run;
        for (let e = a + 2; e <= s; e++) if (!straight(a, e)) { piece(a, e - 1); a = e - 1; }
        piece(a, s);
        run = -1;
      }
    }
  }

  dispose(): void {
    this.root.remove(this.group);
    for (const tm of this.tiles.values()) tm.mesh?.geometry.dispose();
    this.mat.map?.dispose();
    this.mat.dispose();
    this.brickMat.map?.dispose();
    this.brickMat.dispose();
    this.earthMat.map?.dispose();
    this.earthMat.dispose();
  }
}
