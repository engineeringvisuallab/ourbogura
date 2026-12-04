/**
 * OUR BOGURA RAISED ROADS (worker-safe, pure numbers): the roads of Bogura run on earth embankments above the fields.
 *   highway (motorway / trunk) 3-7 m, primary 2-4 m, secondary 1-3 m, tertiary 1-2 m; village roads ~0.5 m, but 1-3 m on LOW land (beel, char)
 *   (Roktim 2026-12-04). The height changes slowly along a road (noise over ~600 m); paths and bridges get no embankment.
 *
 * Each 5 km OSM tile gets a lift raster (4 m nodes, Uint8 in 5 cm steps): how far the road surface / embankment stands above the smooth DEM.
 * TerrainGenerator.sample() raises the ground to it, so chunks, colliders, trees and the main thread all see the same embankments.
 *  - road top: DEM + raise, flat across the carriageway + shoulder, then 1:2 side slopes down to the fields
 *  - a smaller road climbs to the road it meets on a 6 % ramp (max-plus propagation over the road graph)
 *  - near the real areas (AreaData) the top blends to the area pad, near the railway down to the rail level (level crossings)
 * A raster depends only on the lines of its 3 x 3 tiles, so a worker and the main thread build the same numbers.
 */
import { boguraDem } from './BoguraTerrain';
import { AREAS, areaHeight } from './areas/BoguraAreas';
import { RAIL_LINES } from './BoguraRailData';
import { OSM_TILE, loadTile, loadedTile, tileKnown, type OsmLine } from './OsmRoads';

const NODE = 4;
const N = OSM_TILE / NODE; // nodes 0..N per side
const UNIT = 0.05;
const SIDE = 0.5; // embankment side slope (drop per metre)
const RAMP = 0.06; // grade of a smaller road climbing to a bigger one
const SEG = 8; // densify step of the road graph (m)
const JOIN = 2.5;

/** [lo, hi] raise (m) by highway index (index.json `highway`): motorway, trunk, primary, secondary, tertiary, unclassified, residential, living, service, road, track, path, footway, cycleway, steps, pedestrian, bridleway, construction */
const RAISE: ([number, number] | null)[] = [[3, 7], [3, 7], [2, 4], [1, 3], [1, 2], null, null, null, [0.3, 0.6], null, null, null, null, null, null, null, null, [1, 2]];
const VILLAGE = new Set([5, 6, 7, 9, 10]);

function h01(i: number, j: number): number {
  let h = (i * 374761393 + j * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Smooth value noise 0..1. */
function vnoise(x: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(z);
  let fx = x - i, fz = z - j;
  fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
  const a = h01(i, j), b = h01(i + 1, j), c = h01(i, j + 1), d = h01(i + 1, j + 1);
  return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
}
const smooth = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** How LOW the land is here (m below the ground 250 m around). */
function lowness(x: number, z: number): number {
  let s = 0;
  for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; s += boguraDem(x + 250 * Math.cos(a), z + 250 * Math.sin(a)); }
  return s / 8 - boguraDem(x, z);
}

/** Raise (m) of a line at (x, z): 0 = no embankment. */
export function roadRaise(L: OsmLine, x: number, z: number): number {
  if (L.bridge) return 0;
  const n = vnoise(x / 600 + 13.1, z / 600 - 7.7);
  let village = VILLAGE.has(L.h) || (L.h < 0 && L.c === 2);
  let r: [number, number] | null = L.h >= 0 ? RAISE[L.h] ?? null : L.c === 0 ? [3, 7] : L.c === 1 ? [1, 3] : null;
  if (L.h < 0 && L.c === 3) { r = null; village = false; }
  if (L.town) return 0.25 + 0.25 * n; // TOWN streets lie at the level of the shops and houses (Roktim's Sherpur Road / Gohail Road photos)
  if (village) {
    const low = smooth(0.3, 1.5, lowness(x, z));
    return 0.3 + 0.4 * n + (1 + 2 * n - (0.3 + 0.4 * n)) * low;
  }
  return r ? r[0] + (r[1] - r[0]) * n : 0;
}

/** Half width (m) of the flat top: carriageway + shoulder. */
function topHalf(L: OsmLine): number { return L.w / 2 + (L.c <= 1 ? 1.2 : 0.5); }

// ---------- railway distance (level crossings)
const RCELL = 250;
let railGrid: Map<number, number[]> | null = null;
const rkey = (i: number, j: number): number => (i + 4096) * 8192 + (j + 4096);
function railDist(x: number, z: number, max: number): number {
  if (!railGrid) {
    railGrid = new Map();
    RAIL_LINES.forEach((l, li) => {
      for (let k = 0; k + 1 < l.p.length; k++) {
        const [ax, az] = l.p[k], [bx, bz] = l.p[k + 1];
        for (let i = Math.floor((Math.min(ax, bx) - 150) / RCELL); i <= Math.floor((Math.max(ax, bx) + 150) / RCELL); i++)
          for (let j = Math.floor((Math.min(az, bz) - 150) / RCELL); j <= Math.floor((Math.max(az, bz) + 150) / RCELL); j++) {
            const key = rkey(i, j);
            const a = railGrid!.get(key);
            if (a) a.push(li, k); else railGrid!.set(key, [li, k]);
          }
      }
    });
  }
  const a = railGrid.get(rkey(Math.floor(x / RCELL), Math.floor(z / RCELL)));
  let best = max;
  if (a) for (let n = 0; n < a.length; n += 2) {
    const p = RAIL_LINES[a[n]].p, k = a[n + 1];
    const [ax, az] = p[k], [bx, bz] = p[k + 1];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

/** Road top (m above sea) wanted at a point of line L, before the ramps: DEM + raise, blended to the area pads and down at the railway. */
function topAt(L: OsmLine, x: number, z: number): number {
  const B = boguraDem(x, z);
  let lift = roadRaise(L, x, z);
  if (lift > 0) lift *= smooth(12, 120, railDist(x, z, 130));
  let T = B + lift;
  for (const a of AREAS) {
    const r = Math.hypot(x - a.cx, z - a.cz);
    if (r < a.radius + 150) T = areaHeight(a) + (T - areaHeight(a)) * smooth(a.radius - 10, a.radius + 150, r);
  }
  return T;
}

// ---------- per-tile raster
interface Lift { data: Uint8Array }
const lifts = new Map<string, Lift>();
const building = new Map<string, Promise<void>>();

/** Lift (m above the smooth DEM) of the road embankment at (x, z); 0 where no road (or the raster is not built yet). */
export function roadLiftAt(x: number, z: number): number {
  const ti = Math.floor(x / OSM_TILE), tj = Math.floor(z / OSM_TILE);
  const L = lifts.get(`${ti}_${tj}`);
  if (!L) return 0;
  const u = (x - ti * OSM_TILE) / NODE, v = (z - tj * OSM_TILE) / NODE;
  const i = Math.min(N - 1, Math.floor(u)), j = Math.min(N - 1, Math.floor(v));
  const fu = u - i, fv = v - j, W = N + 1, d = L.data, o = j * W + i;
  const p = d[o], q = d[o + 1], r = d[o + W], s = d[o + W + 1];
  if ((p | q | r | s) === 0) return 0;
  return ((p + (q - p) * fu) * (1 - fv) + (r + (s - r) * fu) * fv) * UNIT;
}

/** True when the lift raster of the tile at (x, z) is built (or the tile has no roads). */
export function roadLiftReady(x: number, z: number): boolean {
  const ti = Math.floor(x / OSM_TILE), tj = Math.floor(z / OSM_TILE);
  return lifts.has(`${ti}_${tj}`);
}

/** Loads the road tiles and builds the lift rasters of every tile the box touches (each needs its 3 x 3 neighbours). */
export async function ensureRoadLift(x0: number, z0: number, x1: number, z1: number): Promise<void> {
  const i0 = Math.floor(x0 / OSM_TILE), i1 = Math.floor(x1 / OSM_TILE), j0 = Math.floor(z0 / OSM_TILE), j1 = Math.floor(z1 / OSM_TILE);
  const all: Promise<void>[] = [];
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) all.push(buildTileLift(i, j));
  await Promise.all(all);
}

function buildTileLift(i: number, j: number): Promise<void> {
  const key = `${i}_${j}`;
  if (lifts.has(key)) return Promise.resolve();
  let p = building.get(key);
  if (!p) {
    p = (async () => {
      const loads: Promise<unknown>[] = [];
      for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) loads.push(loadTile(a, b));
      await Promise.all(loads);
      lifts.set(key, { data: computeLift(i, j) });
    })();
    building.set(key, p);
  }
  return p;
}

interface GNode { x: number; z: number; L: OsmLine; T: number; V: number; nb: number[]; w: number[] }

function computeLift(ti: number, tj: number): Uint8Array {
  const W = N + 1;
  const data = new Uint8Array(W * W);
  const X0 = ti * OSM_TILE, Z0 = tj * OSM_TILE;
  // 1. lines of the 3 x 3 tiles (with an embankment), densified into a graph
  const lines: OsmLine[] = [];
  for (let a = ti - 1; a <= ti + 1; a++) for (let b = tj - 1; b <= tj + 1; b++) {
    if (!tileKnown(a, b)) continue;
    const t = loadedTile(a, b);
    if (t) for (const L of t.lines) if (!L.bridge && !(L.h >= 11 && L.h <= 16) && !(L.h < 0 && L.c === 3)) lines.push(L);
  }
  if (!lines.length) return data;
  const nodes: GNode[] = [];
  const lineNodes: number[][] = [];
  const VC = 4;
  const vhash = new Map<number, number[]>();
  const vk = (x: number, z: number): number => (Math.floor(x / VC) + 32768) * 65536 + (Math.floor(z / VC) + 32768);
  for (const L of lines) {
    const ids: number[] = [];
    const p = L.p;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ax = p[k], az = p[k + 1], bx = p[k + 2], bz = p[k + 3];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / SEG));
      for (let s = 0; s < n; s++) ids.push(addNode(ax + ((bx - ax) * s) / n, az + ((bz - az) * s) / n, L));
    }
    ids.push(addNode(p[p.length - 2], p[p.length - 1], L));
    for (let k = 0; k + 1 < ids.length; k++) {
      const a = nodes[ids[k]], b = nodes[ids[k + 1]];
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      a.nb.push(ids[k + 1]); a.w.push(d);
      b.nb.push(ids[k]); b.w.push(d);
    }
    lineNodes.push(ids);
  }
  function addNode(x: number, z: number, L: OsmLine): number {
    const id = nodes.length;
    const T = topAt(L, x, z);
    nodes.push({ x, z, L, T, V: T, nb: [], w: [] });
    const key = vk(x, z);
    const a = vhash.get(key);
    if (a) a.push(id); else vhash.set(key, [id]);
    return id;
  }
  // junction links: nodes of different lines within JOIN m
  for (let id = 0; id < nodes.length; id++) {
    const q = nodes[id];
    const cx = Math.floor(q.x / VC), cz = Math.floor(q.z / VC);
    for (let a = cx - 1; a <= cx + 1; a++) for (let b = cz - 1; b <= cz + 1; b++) {
      const l = vhash.get((a + 32768) * 65536 + (b + 32768));
      if (!l) continue;
      for (const o of l) {
        if (o <= id || nodes[o].L === q.L) continue;
        const d = Math.hypot(nodes[o].x - q.x, nodes[o].z - q.z);
        if (d > JOIN) continue;
        q.nb.push(o); q.w.push(d);
        nodes[o].nb.push(id); nodes[o].w.push(d);
      }
    }
  }
  // 2. ramps: V(n) = max(T(n), V(m) - RAMP * dist) over the graph (max-plus Dijkstra: highest value first)
  const heap: number[] = [];
  const push = (id: number): void => {
    heap.push(id);
    let c = heap.length - 1;
    while (c > 0) { const p = (c - 1) >> 1; if (nodes[heap[p]].V >= nodes[heap[c]].V) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; }
  };
  const pop = (): number => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1, r = l + 1;
        let m = c;
        if (l < heap.length && nodes[heap[l]].V > nodes[heap[m]].V) m = l;
        if (r < heap.length && nodes[heap[r]].V > nodes[heap[m]].V) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]]; c = m;
      }
    }
    return top;
  };
  const done = new Uint8Array(nodes.length);
  for (let id = 0; id < nodes.length; id++) push(id);
  while (heap.length) {
    const id = pop();
    if (done[id]) continue;
    done[id] = 1;
    const q = nodes[id];
    for (let k = 0; k < q.nb.length; k++) {
      const o = q.nb[k];
      if (done[o]) continue;
      const v = q.V - RAMP * q.w[k];
      if (v > nodes[o].V) { nodes[o].V = v; push(o); }
    }
  }
  // 3. stamp every segment near this tile: flat top, then the side slopes; value = height above the DEM at the node
  const Bn = new Float32Array(W * W).fill(NaN);
  const B = (i: number, j: number): number => {
    const o = j * W + i;
    let v = Bn[o];
    if (Number.isNaN(v)) { v = boguraDem(X0 + i * NODE, Z0 + j * NODE); Bn[o] = v; }
    return v;
  };
  const best = new Float32Array(W * W).fill(-1e9);
  lines.forEach((L, li) => {
    const ids = lineNodes[li];
    const hw = topHalf(L);
    for (let k = 0; k + 1 < ids.length; k++) {
      const a = nodes[ids[k]], b = nodes[ids[k + 1]];
      const lift = Math.max(a.V - boguraDem(a.x, a.z), b.V - boguraDem(b.x, b.z));
      if (lift <= 0.02) continue;
      const reach = hw + lift / SIDE + NODE;
      const minx = Math.min(a.x, b.x) - reach, maxx = Math.max(a.x, b.x) + reach, minz = Math.min(a.z, b.z) - reach, maxz = Math.max(a.z, b.z) + reach;
      if (maxx < X0 || minx > X0 + OSM_TILE || maxz < Z0 || minz > Z0 + OSM_TILE) continue;
      const i0 = Math.max(0, Math.ceil((minx - X0) / NODE)), i1 = Math.min(N, Math.floor((maxx - X0) / NODE));
      const j0 = Math.max(0, Math.ceil((minz - Z0) / NODE)), j1 = Math.min(N, Math.floor((maxz - Z0) / NODE));
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = X0 + i * NODE, z = Z0 + j * NODE;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l2));
        const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
        if (d > reach) continue;
        const S = a.V + (b.V - a.V) * t - SIDE * Math.max(0, d - hw);
        const o = j * W + i;
        if (S > best[o]) best[o] = S;
      }
    }
  });
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
    const o = j * W + i;
    if (best[o] < -1e8) continue;
    const r = best[o] - B(i, j);
    if (r > 0) data[o] = Math.min(255, Math.round(r / UNIT));
  }
  return data;
}
